import express, { Express, Request, Response, NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  PromoLanguage,
  PromoTone,
  ShopSettings,
  TriageResponse,
  ValidationErrorDetail,
} from '../shared/types.js';
import {
  parseStructuredTextPaste,
  sanitizeCsvCell,
  sanitizeText,
  validateInventoryItemInput,
} from '../shared/validation.js';
import { evaluateInventoryTriage, getTodayIsoDate } from '../shared/triage.js';
import { createDatabase, ShopSenseDb } from './db.js';
import {
  enrichTriageNotesWithGemini,
  generatePromoWithFallback,
} from './geminiService.js';

export interface CreateAppOptions {
  dbPath?: string;
  seedIfEmpty?: boolean;
  geminiApiKey?: string;
  staticDir?: string;
  rateLimitMax?: {
    aiTriage?: number;
    promos?: number;
    bulk?: number;
  };
}

export interface AppInstance {
  app: Express;
  db: ShopSenseDb;
}

function createRateLimiter(windowMs: number, maxRequests: number) {
  const buckets = new Map<string, { count: number; resetAt: number }>();

  return (req: Request, res: Response): boolean => {
    if (maxRequests <= 0) return true;
    const now = Date.now();
    if (buckets.size >= 500) {
      for (const [k, b] of buckets.entries()) {
        if (now >= b.resetAt) buckets.delete(k);
      }
      while (buckets.size >= 2000) {
        const oldest = buckets.keys().next().value;
        if (oldest === undefined) break;
        buckets.delete(oldest);
      }
    }

    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const existing = buckets.get(key);
    if (!existing || now >= existing.resetAt) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return true;
    }

    existing.count += 1;
    if (existing.count > maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'Too many requests. Please try again shortly.',
      });
      return false;
    }
    return true;
  };
}

export function createApp(options: CreateAppOptions = {}): AppInstance {
  const dbPath =
    options.dbPath ||
    process.env.SHOPSENSE_DB_PATH ||
    path.resolve(process.cwd(), 'data', 'shopsense.db');
  const db = createDatabase(dbPath, {
    seedIfEmpty: options.seedIfEmpty ?? true,
  });

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '128kb' }));

  const aiTriageLimiter = createRateLimiter(
    60_000,
    options.rateLimitMax?.aiTriage ?? 20
  );
  const promoLimiter = createRateLimiter(
    60_000,
    options.rateLimitMax?.promos ?? 30
  );
  const bulkLimiter = createRateLimiter(
    60_000,
    options.rateLimitMax?.bulk ?? 20
  );

  // Security headers
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-XSS-Protection', '0');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(self), geolocation=()'
    );
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; base-uri 'self'; frame-ancestors 'none'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self';"
    );
    next();
  });

  // Healthcheck (Cloud Run & integration verification)
  app.get('/api/health', (_req: Request, res: Response) => {
    const geminiConfigured = Boolean(
      (options.geminiApiKey ?? process.env.GEMINI_API_KEY ?? '').trim()
    );
    res.json({
      ok: true,
      service: 'shopsense-api',
      geminiConfigured,
      itemCount: db.countItems(),
      timestamp: new Date().toISOString(),
    });
  });

  // Shop settings
  app.get('/api/settings', (_req: Request, res: Response) => {
    res.json(db.getSettings());
  });

  app.put('/api/settings', (req: Request, res: Response) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Invalid settings payload.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const shopName = sanitizeText(body.shopName, 80);
    const neighborhood = sanitizeText(body.neighborhood, 80);
    const pickupWindow = sanitizeText(body.pickupWindow, 60);
    const allowedCurrencies = new Set(['₹', '$', '€', '£']);
    const errors: ValidationErrorDetail[] = [];

    if (shopName.length < 2 || neighborhood.length < 2 || pickupWindow.length < 2) {
      errors.push({
        field: 'settings',
        message: 'Shop name, neighborhood, and pickup window must each be at least 2 characters.',
      });
    }

    const rawCurrency = body.currencySymbol;
    if (
      rawCurrency !== undefined &&
      (typeof rawCurrency !== 'string' || !allowedCurrencies.has(rawCurrency))
    ) {
      errors.push({
        field: 'currencySymbol',
        message: 'Currency symbol must be one of ₹, $, €, or £.',
      });
    }

    if (errors.length > 0) {
      res.status(400).json({
        error: 'Validation failed',
        errors,
      });
      return;
    }

    const currencySymbol = typeof rawCurrency === 'string' ? rawCurrency : '₹';
    const updated: ShopSettings = {
      shopName,
      neighborhood,
      currencySymbol,
      pickupWindow,
    };
    res.json(db.updateSettings(updated));
  });

  // List inventory + live triage
  app.get('/api/inventory', (_req: Request, res: Response) => {
    const settings = db.getSettings();
    const items = db.listItems();
    const { results, summary } = evaluateInventoryTriage(
      items,
      settings.currencySymbol
    );
    const response: TriageResponse = {
      items: results,
      summary,
      aiSource: 'deterministic',
      evaluatedAt: new Date().toISOString(),
    };
    res.json(response);
  });

  // Create single inventory item with strict server validation
  app.post('/api/inventory', (req: Request, res: Response) => {
    const validation = validateInventoryItemInput(req.body);
    if (!validation.ok) {
      res.status(400).json({
        error: 'Validation failed',
        errors: validation.errors,
      });
      return;
    }
    const created = db.createItem(validation.value);
    res.status(201).json(created);
  });

  // Bulk structured text-paste or JSON array import
  app.post('/api/inventory/bulk', (req: Request, res: Response) => {
    if (!bulkLimiter(req, res)) return;

    const body = req.body as Record<string, unknown>;
    if (!body || (typeof body.rawText !== 'string' && !Array.isArray(body.items))) {
      res.status(400).json({
        error: 'Provide either rawText (string) or items (array).',
      });
      return;
    }

    if (typeof body.rawText === 'string') {
      const parsed = parseStructuredTextPaste(body.rawText);
      if (parsed.items.length === 0) {
        res.status(400).json({
          error: 'No valid inventory rows found.',
          lineErrors: parsed.errors,
        });
        return;
      }
      const created = db.createItemsBulk(parsed.items);
      res.status(201).json({
        addedCount: created.length,
        added: created,
        lineErrors: parsed.errors,
      });
      return;
    }

    const arr = body.items as unknown[];
    if (arr.length > 500) {
      res.status(400).json({
        error: 'Bulk import is limited to 500 items per request.',
      });
      return;
    }

    const validItems = [];
    const errors: Array<{ line: number; raw: string; error: string }> = [];
    for (let i = 0; i < arr.length; i++) {
      const check = validateInventoryItemInput(arr[i]);
      if (check.ok) {
        validItems.push(check.value);
      } else {
        errors.push({
          line: i + 1,
          raw: `Row ${i + 1}`,
          error: check.errors.map((e) => e.message).join(' '),
        });
      }
    }

    if (validItems.length === 0) {
      res.status(400).json({
        error: 'All submitted rows failed validation.',
        lineErrors: errors,
      });
      return;
    }

    const created = db.createItemsBulk(validItems);
    res.status(201).json({
      addedCount: created.length,
      added: created,
      lineErrors: errors,
    });
  });

  // Update inventory item
  app.patch('/api/inventory/:id', (req: Request, res: Response) => {
    const id = sanitizeText(req.params.id, 64);
    const existing = db.getItemById(id);
    if (!existing) {
      res.status(404).json({ error: 'Inventory item not found.' });
      return;
    }

    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Invalid update payload.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const merged = {
      name: body.name !== undefined ? body.name : existing.name,
      quantity: body.quantity !== undefined ? body.quantity : existing.quantity,
      unitPrice: body.unitPrice !== undefined ? body.unitPrice : existing.unitPrice,
      expiryOrRestockDate:
        body.expiryOrRestockDate !== undefined
          ? body.expiryOrRestockDate
          : existing.expiryOrRestockDate,
      dateType: body.dateType !== undefined ? body.dateType : existing.dateType,
      category: body.category !== undefined ? body.category : existing.category,
      unit: body.unit !== undefined ? body.unit : existing.unit,
      dailySalesRate:
        body.dailySalesRate !== undefined ? body.dailySalesRate : existing.dailySalesRate,
      lowStockThreshold:
        body.lowStockThreshold !== undefined
          ? body.lowStockThreshold
          : existing.lowStockThreshold,
      daysUnsold: body.daysUnsold !== undefined ? body.daysUnsold : existing.daysUnsold,
    };

    const validation = validateInventoryItemInput(merged);
    if (!validation.ok) {
      res.status(400).json({
        error: 'Validation failed',
        errors: validation.errors,
      });
      return;
    }

    const updated = db.updateItem(id, validation.value);
    res.json(updated);
  });

  // Delete inventory item
  app.delete('/api/inventory/:id', (req: Request, res: Response) => {
    const id = sanitizeText(req.params.id, 64);
    const deleted = db.deleteItem(id);
    if (!deleted) {
      res.status(404).json({ error: 'Inventory item not found.' });
      return;
    }
    res.status(204).send();
  });

  // Export formula-safe CSV
  app.get('/api/inventory/export/csv', (_req: Request, res: Response) => {
    const items = db.listItems();
    const header = [
      'Item Name',
      'Quantity',
      'Unit',
      'Unit Price',
      'Date Type',
      'Expiry or Restock Date',
      'Daily Sales Rate',
      'Low Stock Threshold',
      'Days Unsold',
      'Category',
    ].join(',');
    const rows = items.map((it) =>
      [
        sanitizeCsvCell(it.name),
        sanitizeCsvCell(it.quantity),
        sanitizeCsvCell(it.unit),
        sanitizeCsvCell(it.unitPrice),
        sanitizeCsvCell(it.dateType),
        sanitizeCsvCell(it.expiryOrRestockDate || ''),
        sanitizeCsvCell(it.dailySalesRate),
        sanitizeCsvCell(it.lowStockThreshold),
        sanitizeCsvCell(it.daysUnsold),
        sanitizeCsvCell(it.category),
      ].join(',')
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="shopsense-inventory-${getTodayIsoDate()}.csv"`
    );
    res.send([header, ...rows].join('\n'));
  });

  // Triage endpoint (deterministic + optional Gemini reasoning when ?ai=1)
  app.get('/api/triage', async (req: Request, res: Response) => {
    const useAi = req.query.ai === '1';
    if (useAi && !aiTriageLimiter(req, res)) {
      return;
    }

    const settings = db.getSettings();
    const items = db.listItems();
    const { results, summary } = evaluateInventoryTriage(
      items,
      settings.currencySymbol
    );

    if (useAi) {
      const enriched = await enrichTriageNotesWithGemini(
        results,
        settings,
        options.geminiApiKey
      );
      const response: TriageResponse = {
        items: enriched.results,
        summary,
        aiSource: enriched.aiSource,
        evaluatedAt: new Date().toISOString(),
      };
      res.json(response);
      return;
    }

    const response: TriageResponse = {
      items: results,
      summary,
      aiSource: 'deterministic',
      evaluatedAt: new Date().toISOString(),
    };
    res.json(response);
  });

  // Hyperlocal Promo generator endpoint
  app.post('/api/promos/generate', async (req: Request, res: Response) => {
    if (!promoLimiter(req, res)) return;

    const body = req.body as Record<string, unknown>;
    const itemId = sanitizeText(body?.itemId, 64);
    if (!itemId) {
      res.status(400).json({ error: 'itemId is required.' });
      return;
    }

    const settings = db.getSettings();
    const items = db.listItems();
    const { results } = evaluateInventoryTriage(items, settings.currencySymbol);
    const triage = results.find((r) => r.item.id === itemId);
    if (!triage) {
      res.status(404).json({ error: 'Inventory item not found for promo generation.' });
      return;
    }

    const rawLang = body?.language;
    const language: PromoLanguage =
      rawLang === 'hi' || rawLang === 'mr' || rawLang === 'en' ? rawLang : 'en';

    const rawTone = body?.tone;
    const tone: PromoTone =
      rawTone === 'urgent' || rawTone === 'vip' || rawTone === 'neighborly'
        ? rawTone
        : 'neighborly';

    let discountPct: number | undefined;
    if (body?.discountPct !== undefined) {
      const num = Number(body.discountPct);
      if (!Number.isFinite(num) || num < 5 || num > 70) {
        res.status(400).json({ error: 'discountPct must be between 5 and 70.' });
        return;
      }
      discountPct = Math.round(num);
    }

    const promo = await generatePromoWithFallback({
      triage,
      shop: settings,
      language,
      tone,
      discountPct,
      geminiApiKey: options.geminiApiKey,
    });

    res.json(promo);
  });

  // API 404 JSON fallback
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Malformed JSON and safe error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Malformed JSON request body.' });
      return;
    }
    res.status(500).json({ error: 'Internal server error.' });
  });

  // Serve built Vite static files in production
  const staticDir =
    options.staticDir || path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(staticDir)) {
    app.use(express.static(staticDir));
    app.get(/^(?!\/api\/).*/, (_req: Request, res: Response) => {
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  }

  return { app, db };
}
