import { describe, expect, it } from 'vitest';
import {
  parseAndValidateDate,
  parseStructuredTextPaste,
  sanitizeCsvCell,
  sanitizeText,
  validateInventoryItemInput,
} from '../shared/validation.js';

describe('Input Validation & Sanitization', () => {
  it('sanitizes HTML tags, control chars, and dangerous URI schemes', () => {
    const cleaned = sanitizeText('<script>alert(1)</script>Fresh <b>Milk</b>\x00 javascript:void(0)');
    expect(cleaned).not.toContain('<script>');
    expect(cleaned).not.toContain('<b>');
    expect(cleaned.toLowerCase()).not.toContain('javascript:');
    expect(cleaned).toContain('Fresh Milk');
  });

  it('neutralizes CSV formula injection prefixes', () => {
    expect(sanitizeCsvCell('=HYPERLINK("http://evil.example")')).toBe(
      `"'=HYPERLINK(""http://evil.example"")"`
    );
    expect(sanitizeCsvCell('+SUM(A1:A2)')).toBe(`"'+SUM(A1:A2)"`);
    expect(sanitizeCsvCell('Normal Bread')).toBe(`"Normal Bread"`);
  });

  it('rejects malformed and impossible calendar dates gracefully', () => {
    expect(parseAndValidateDate('2026-02-30').valid).toBe(false);
    expect(parseAndValidateDate('not-a-date').valid).toBe(false);
    expect(parseAndValidateDate('2026-13-01').valid).toBe(false);

    const validIso = parseAndValidateDate('2026-12-05');
    expect(validIso.valid).toBe(true);
    expect(validIso.isoDate).toBe('2026-12-05');

    const validSlash = parseAndValidateDate('05/12/2026');
    expect(validSlash.valid).toBe(true);
    expect(validSlash.isoDate).toBe('2026-12-05');
  });

  it('rejects negative quantities and negative or zero unit prices', () => {
    const negQty = validateInventoryItemInput({
      name: 'Fresh Curd',
      quantity: -5,
      unitPrice: 50,
      expiryOrRestockDate: '2026-12-05',
    });
    expect(negQty.ok).toBe(false);
    if (!negQty.ok) {
      expect(negQty.errors.some((e) => e.field === 'quantity')).toBe(true);
    }

    const negPrice = validateInventoryItemInput({
      name: 'Fresh Curd',
      quantity: 10,
      unitPrice: -20,
      expiryOrRestockDate: '2026-12-05',
    });
    expect(negPrice.ok).toBe(false);
    if (!negPrice.ok) {
      expect(negPrice.errors.some((e) => e.field === 'unitPrice')).toBe(true);
    }

    const zeroPrice = validateInventoryItemInput({
      name: 'Fresh Curd',
      quantity: 10,
      unitPrice: 0,
    });
    expect(zeroPrice.ok).toBe(false);
  });

  it('parses structured multi-line text paste and isolates invalid rows', () => {
    const raw = [
      'Item Name, Quantity, Unit Price, Expiry Date, Daily Sales, Category',
      'Fresh Paneer, 12, 95, 2026-12-01, 4, Dairy',
      'Bad Item, -3, 40, 2026-02-30',
      'Organic Honey, 8, 250, 2027-01-15, 0.2, Pantry',
    ].join('\n');

    const result = parseStructuredTextPaste(raw);
    expect(result.items).toHaveLength(2);
    expect(result.items[0].name).toBe('Fresh Paneer');
    expect(result.items[1].name).toBe('Organic Honey');
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].line).toBe(3);
  });

  it('parses currency prefixes and quoted commas in structured paste cleanly', () => {
    const raw = '"Basmati Rice, Aged", 10, €12.50, 2027-01-10, 2, Staples\nOlive Oil, 5, £8.40, 15/02/2027';
    const result = parseStructuredTextPaste(raw);
    expect(result.errors).toHaveLength(0);
    expect(result.items).toHaveLength(2);
    expect(result.items[0].name).toBe('Basmati Rice, Aged');
    expect(result.items[0].unitPrice).toBe(12.5);
    expect(result.items[1].unitPrice).toBe(8.4);
    expect(result.items[1].expiryOrRestockDate).toBe('2027-02-15');
  });
});
