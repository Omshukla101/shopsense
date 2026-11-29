import {
  DateType,
  InventoryItemInput,
  ValidationErrorDetail,
} from './types.js';

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/g;
const HTML_TAG_RE = /<[^>]*>?/g;
const DANGEROUS_URI_RE = /\b(javascript|vbscript|data):/gi;
const CSV_FORMULA_PREFIX_RE = /^[=+\-@\t\r]+/;

/**
 * Sanitizes free-text user input against XSS/HTML injection, control characters,
 * and dangerous URI schemes while preserving normal merchant product characters.
 */
export function sanitizeText(raw: unknown, maxLength = 120): string {
  if (typeof raw !== 'string') return '';
  let cleaned = raw
    .replace(CONTROL_CHARS_RE, ' ')
    .replace(HTML_TAG_RE, '')
    .replace(DANGEROUS_URI_RE, '')
    .replace(/[<>`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length > maxLength) {
    cleaned = cleaned.slice(0, maxLength).trim();
  }
  return cleaned;
}

/**
 * Neutralizes spreadsheet formula injection when exporting CSV cells.
 */
export function sanitizeCsvCell(value: string | number): string {
  const str = String(value);
  const safe = CSV_FORMULA_PREFIX_RE.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

/**
 * Validates and normalizes date strings to canonical YYYY-MM-DD.
 * Rejects impossible calendar dates (e.g. 2026-02-30) and malformed strings.
 */
export function parseAndValidateDate(rawDate: unknown): {
  valid: boolean;
  isoDate: string | null;
  error?: string;
} {
  if (rawDate === null || rawDate === undefined || String(rawDate).trim() === '') {
    return { valid: true, isoDate: null };
  }

  if (typeof rawDate !== 'string') {
    return { valid: false, isoDate: null, error: 'Date must be a text string in YYYY-MM-DD format.' };
  }

  const trimmed = rawDate.trim();
  let year: number;
  let month: number;
  let day: number;

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  const slashMatch = /^(\d{2})[\/\-](\d{2})[\/\-](\d{4})$/.exec(trimmed);

  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else if (slashMatch) {
    // Interpret DD/MM/YYYY or DD-MM-YYYY
    day = Number(slashMatch[1]);
    month = Number(slashMatch[2]);
    year = Number(slashMatch[3]);
  } else {
    return {
      valid: false,
      isoDate: null,
      error: `Malformed date "${sanitizeText(trimmed, 30)}". Use YYYY-MM-DD (e.g. 2026-12-05).`,
    };
  }

  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return {
      valid: false,
      isoDate: null,
      error: `Invalid calendar date "${sanitizeText(trimmed, 30)}".`,
    };
  }

  const checkDate = new Date(Date.UTC(year, month - 1, day));
  if (
    checkDate.getUTCFullYear() !== year ||
    checkDate.getUTCMonth() !== month - 1 ||
    checkDate.getUTCDate() !== day
  ) {
    return {
      valid: false,
      isoDate: null,
      error: `Calendar date "${sanitizeText(trimmed, 30)}" does not exist.`,
    };
  }

  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return { valid: true, isoDate: `${year}-${mm}-${dd}` };
}

function parseFiniteNumber(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    const cleaned = raw.trim().replace(/[₹$€£,]/g, '');
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

/**
 * Validates and sanitizes an inventory item payload for both client forms and server APIs.
 */
export function validateInventoryItemInput(
  raw: unknown
): { ok: true; value: InventoryItemInput } | { ok: false; errors: ValidationErrorDetail[] } {
  const errors: ValidationErrorDetail[] = [];

  if (!raw || typeof raw !== 'object') {
    return { ok: false, errors: [{ field: 'body', message: 'Invalid item payload.' }] };
  }

  const record = raw as Record<string, unknown>;
  const name = sanitizeText(record.name, 100);
  if (name.length < 2) {
    errors.push({
      field: 'name',
      message: 'Item name is required and must be at least 2 safe characters.',
    });
  }

  const quantity = parseFiniteNumber(record.quantity);
  if (quantity === null || quantity < 0 || quantity > 1_000_000) {
    errors.push({
      field: 'quantity',
      message: 'Quantity must be a non-negative number (0 to 1,000,000).',
    });
  }

  const unitPrice = parseFiniteNumber(record.unitPrice);
  if (unitPrice === null || unitPrice <= 0 || unitPrice > 1_000_000) {
    errors.push({
      field: 'unitPrice',
      message: 'Unit price must be greater than 0 and cannot be negative.',
    });
  }

  const rawDateType = record.dateType;
  const dateType: DateType =
    rawDateType === 'restock' || rawDateType === 'expiry' ? rawDateType : 'expiry';
  if (rawDateType !== undefined && rawDateType !== 'expiry' && rawDateType !== 'restock') {
    errors.push({
      field: 'dateType',
      message: 'Date type must be either "expiry" or "restock".',
    });
  }

  const dateCheck = parseAndValidateDate(record.expiryOrRestockDate);
  if (!dateCheck.valid) {
    errors.push({
      field: 'expiryOrRestockDate',
      message: dateCheck.error || 'Malformed date.',
    });
  }

  const dailySalesRate =
    record.dailySalesRate === undefined || record.dailySalesRate === ''
      ? 1
      : parseFiniteNumber(record.dailySalesRate);
  if (dailySalesRate === null || dailySalesRate < 0 || dailySalesRate > 100_000) {
    errors.push({
      field: 'dailySalesRate',
      message: 'Daily sales rate must be 0 or greater.',
    });
  }

  const lowStockThreshold =
    record.lowStockThreshold === undefined || record.lowStockThreshold === ''
      ? 5
      : parseFiniteNumber(record.lowStockThreshold);
  if (lowStockThreshold === null || lowStockThreshold < 0 || lowStockThreshold > 100_000) {
    errors.push({
      field: 'lowStockThreshold',
      message: 'Low stock threshold must be 0 or greater.',
    });
  }

  const daysUnsold =
    record.daysUnsold === undefined || record.daysUnsold === ''
      ? 0
      : parseFiniteNumber(record.daysUnsold);
  if (daysUnsold === null || daysUnsold < 0 || daysUnsold > 3650) {
    errors.push({
      field: 'daysUnsold',
      message: 'Days unsold must be between 0 and 3650.',
    });
  }

  const category = sanitizeText(record.category, 50) || 'General';
  const unit = sanitizeText(record.unit, 20) || 'units';

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      name,
      quantity: Math.round((quantity as number) * 100) / 100,
      unitPrice: Math.round((unitPrice as number) * 100) / 100,
      expiryOrRestockDate: dateCheck.isoDate,
      dateType,
      category,
      unit,
      dailySalesRate: Math.round((dailySalesRate as number) * 100) / 100,
      lowStockThreshold: Math.round((lowStockThreshold as number) * 100) / 100,
      daysUnsold: Math.round(daysUnsold as number),
    },
  };
}

function splitDelimitedLine(line: string, delimiter: string): string[] {
  if (delimiter !== ',') {
    return line.split(delimiter).map((p) => p.trim().replace(/^"|"$/g, ''));
  }
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

/**
 * Parses structured multi-line text pasted by a shop owner (comma, pipe, tab, or semicolon separated):
 * Format: Item Name, Quantity, Unit Price, Expiry/Restock Date [, Daily Sales] [, Category]
 */
export function parseStructuredTextPaste(rawText: string): {
  items: InventoryItemInput[];
  errors: Array<{ line: number; raw: string; error: string }>;
} {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 500);

  const items: InventoryItemInput[] = [];
  const errors: Array<{ line: number; raw: string; error: string }> = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // Skip header line if present
    if (i === 0 && /item\s*name/i.test(line) && /qty|quantity/i.test(line)) {
      continue;
    }

    const delimiter = line.includes('|')
      ? '|'
      : line.includes('\t')
        ? '\t'
        : line.includes(';')
          ? ';'
          : ',';

    const parts = splitDelimitedLine(line, delimiter);
    if (parts.length < 3) {
      errors.push({
        line: i + 1,
        raw: sanitizeText(line, 80),
        error: 'Expected at least: Item Name, Quantity, Unit Price [, Date YYYY-MM-DD]',
      });
      continue;
    }

    const [name, qtyStr, priceStr, dateStr, salesStr, categoryStr] = parts;
    const validation = validateInventoryItemInput({
      name,
      quantity: qtyStr,
      unitPrice: priceStr,
      expiryOrRestockDate: dateStr || null,
      dateType: 'expiry',
      dailySalesRate: salesStr || 1,
      category: categoryStr || 'General',
    });

    if (!validation.ok) {
      errors.push({
        line: i + 1,
        raw: sanitizeText(line, 80),
        error: validation.errors.map((e) => e.message).join(' '),
      });
    } else {
      items.push(validation.value);
    }
  }

  return { items, errors };
}
