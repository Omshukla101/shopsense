import express, { Express, Request, Response, NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  PromoLanguage,
  PromoTone,
  ShopSettings,
  TriageResponse,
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
}

export interface AppInstance {
  app: Express;
  db: ShopSenseDb;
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
  app.disable('x-powered-by');
  app.use(express.json({ limit: '128kb' }));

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
    const body = req.body as Record<string, unknown>;
    const shopName = sanitizeText(body?.shopName, 80);
    const neighborhood = sanitizeText(body?.neighborhood, 80);
    const pickupWindow = sanitizeText(body?.pickupWindow, 60);
    const allowedCurrencies = new Set(['₹', '$', '€', '£']);
    const currencySymbol =
      typeof body?.currencySymbol === 'string' &&
      allowedCurrencies.has(body.currencySymbol)
        ? body.currencySymbol
        : '₹';

    if (shopName.length < 2 || neighborhood.length < 2 || pickupWindow.length < 2) {
      res.status(400).json({
        error: 'Validation failed',
        errors: [
          {
            field: 'settings',
            message: 'Shop name, neighborhood, and pickup window must each be at least 2 characters.',
          },
        ],
      });
      return;
    }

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
      const created = parsed.items.map((item) => db.createItem(item));
      res.status(201).json({
        addedCount: created.length,
        added: created,
        lineErrors: parsed.errors,
      });
      return;
    }

    const validItems = [];
    const errors: Array<{ line: number; raw: string; error: string }> = [];
    const arr = (body.items as unknown[]).slice(0, 500);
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

    const created = validItems.map((item) => db.createItem(item));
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

    const merged = {
      name: req.body?.name ?? existing.name,
      quantity: req.body?.quantity ?? existing.quantity,
      unitPrice: req.body?.unitPrice ?? existing.unitPrice,
      expiryOrRestockDate:
        req.body?.expiryOrRestockDate !== undefined
          ? req.body.expiryOrRestockDate
          : existing.expiryOrRestockDate,
      dateType: req.body?.dateType ?? existing.dateType,
      category: req.body?.category ?? existing.category,
      unit: req.body?.unit ?? existing.unit,
      dailySalesRate: req.body?.dailySalesRate ?? existing.dailySalesRate,
      lowStockThreshold: req.body?.lowStockThreshold ?? existing.lowStockThreshold,
      daysUnsold: req.body?.daysUnsold ?? existing.daysUnsold,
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

  // Triage endpoint (deterministic + optional Gemini reasoning)
  app.get('/api/triage', async (req: Request, res: Response) => {
    const settings = db.getSettings();
    const items = db.listItems();
    const { results, summary } = evaluateInventoryTriage(
      items,
      settings.currencySymbol
    );

    const useAi = req.query.ai !== '0';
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
