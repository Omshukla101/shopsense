import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getLocalIsoDate } from '../shared/triage.js';
import {
  InventoryItem,
  InventoryItemInput,
  ShopSettings,
} from '../shared/types.js';

export interface ShopSenseDb {
  getSettings(): ShopSettings;
  updateSettings(settings: ShopSettings): ShopSettings;
  listItems(): InventoryItem[];
  getItemById(id: string): InventoryItem | null;
  createItem(input: InventoryItemInput): InventoryItem;
  createItemsBulk(inputs: InventoryItemInput[]): InventoryItem[];
  updateItem(id: string, input: InventoryItemInput): InventoryItem | null;
  deleteItem(id: string): boolean;
  countItems(): number;
  close(): void;
}

function addDaysIso(days: number): string {
  return getLocalIsoDate(days);
}

const DEFAULT_SETTINGS: ShopSettings = {
  shopName: 'FreshBasket Neighborhood Store',
  neighborhood: 'MG Road & 4th Cross',
  currencySymbol: '₹',
  pickupWindow: 'Today before 9:00 PM',
};

function getStarterItems(): InventoryItemInput[] {
  return [
    {
      name: 'Fresh Malai Paneer (200g)',
      quantity: 18,
      unitPrice: 95,
      expiryOrRestockDate: addDaysIso(1),
      dateType: 'expiry',
      category: 'Dairy & Fresh',
      unit: 'packs',
      dailySalesRate: 5,
      lowStockThreshold: 6,
      daysUnsold: 0,
    },
    {
      name: 'Whole Wheat Artisanal Bread',
      quantity: 14,
      unitPrice: 60,
      expiryOrRestockDate: addDaysIso(2),
      dateType: 'expiry',
      category: 'Bakery',
      unit: 'loaves',
      dailySalesRate: 4,
      lowStockThreshold: 5,
      daysUnsold: 0,
    },
    {
      name: 'FarmFresh A2 Milk (1L)',
      quantity: 4,
      unitPrice: 75,
      expiryOrRestockDate: addDaysIso(1),
      dateType: 'restock',
      category: 'Dairy & Fresh',
      unit: 'bottles',
      dailySalesRate: 14,
      lowStockThreshold: 8,
      daysUnsold: 0,
    },
    {
      name: 'Organic Tri-Color Quinoa (500g)',
      quantity: 16,
      unitPrice: 320,
      expiryOrRestockDate: addDaysIso(120),
      dateType: 'expiry',
      category: 'Pantry & Grains',
      unit: 'packs',
      dailySalesRate: 0.15,
      lowStockThreshold: 3,
      daysUnsold: 26,
    },
    {
      name: 'Cold-Pressed Flaxseed Oil (250ml)',
      quantity: 12,
      unitPrice: 240,
      expiryOrRestockDate: addDaysIso(90),
      dateType: 'expiry',
      category: 'Cooking Oils',
      unit: 'bottles',
      dailySalesRate: 0.2,
      lowStockThreshold: 3,
      daysUnsold: 21,
    },
    {
      name: 'Classic Basmati Rice (5kg)',
      quantity: 22,
      unitPrice: 540,
      expiryOrRestockDate: addDaysIso(240),
      dateType: 'expiry',
      category: 'Staples',
      unit: 'bags',
      dailySalesRate: 3,
      lowStockThreshold: 5,
      daysUnsold: 0,
    },
  ];
}

export function createDatabase(
  dbPath: string,
  options: { seedIfEmpty?: boolean } = {}
): ShopSenseDb {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS inventory_items (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      quantity REAL NOT NULL,
      unit_price REAL NOT NULL,
      expiry_or_restock_date TEXT,
      date_type TEXT NOT NULL,
      category TEXT NOT NULL,
      unit TEXT NOT NULL,
      daily_sales_rate REAL NOT NULL,
      low_stock_threshold REAL NOT NULL,
      days_unsold INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS shop_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      shop_name TEXT NOT NULL,
      neighborhood TEXT NOT NULL,
      currency_symbol TEXT NOT NULL,
      pickup_window TEXT NOT NULL
    );
  `);

  const existingSettings = db
    .prepare('SELECT shop_name, neighborhood, currency_symbol, pickup_window FROM shop_settings WHERE id = 1')
    .get() as Record<string, string> | undefined;

  if (!existingSettings) {
    db.prepare(
      'INSERT INTO shop_settings (id, shop_name, neighborhood, currency_symbol, pickup_window) VALUES (1, ?, ?, ?, ?)'
    ).run(
      DEFAULT_SETTINGS.shopName,
      DEFAULT_SETTINGS.neighborhood,
      DEFAULT_SETTINGS.currencySymbol,
      DEFAULT_SETTINGS.pickupWindow
    );
  }

  const mapRow = (row: Record<string, unknown>): InventoryItem => ({
    id: String(row.id),
    name: String(row.name),
    quantity: Number(row.quantity),
    unitPrice: Number(row.unit_price),
    expiryOrRestockDate: row.expiry_or_restock_date
      ? String(row.expiry_or_restock_date)
      : null,
    dateType: (row.date_type === 'restock' ? 'restock' : 'expiry'),
    category: String(row.category),
    unit: String(row.unit),
    dailySalesRate: Number(row.daily_sales_rate),
    lowStockThreshold: Number(row.low_stock_threshold),
    daysUnsold: Number(row.days_unsold),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  });

  const insertStmt = db.prepare(`
    INSERT INTO inventory_items (
      id, name, quantity, unit_price, expiry_or_restock_date, date_type,
      category, unit, daily_sales_rate, low_stock_threshold, days_unsold,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const createItem = (input: InventoryItemInput): InventoryItem => {
    const now = new Date().toISOString();
    const id = `item-${randomUUID()}`;
    insertStmt.run(
      id,
      input.name,
      input.quantity,
      input.unitPrice,
      input.expiryOrRestockDate,
      input.dateType,
      input.category,
      input.unit,
      input.dailySalesRate,
      input.lowStockThreshold,
      input.daysUnsold,
      now,
      now
    );
    return { ...input, id, createdAt: now, updatedAt: now };
  };

  const createItemsBulk = (inputs: InventoryItemInput[]): InventoryItem[] => {
    if (inputs.length === 0) return [];
    db.exec('BEGIN IMMEDIATE');
    try {
      const created = inputs.map((input) => createItem(input));
      db.exec('COMMIT');
      return created;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  };

  const countRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM inventory_items')
    .get() as { cnt: number };

  if (options.seedIfEmpty && countRow.cnt === 0) {
    createItemsBulk(getStarterItems());
  }

  return {
    getSettings(): ShopSettings {
      const row = db
        .prepare('SELECT shop_name, neighborhood, currency_symbol, pickup_window FROM shop_settings WHERE id = 1')
        .get() as Record<string, string>;
      return {
        shopName: row.shop_name,
        neighborhood: row.neighborhood,
        currencySymbol: row.currency_symbol,
        pickupWindow: row.pickup_window,
      };
    },

    updateSettings(settings: ShopSettings): ShopSettings {
      db.prepare(
        'UPDATE shop_settings SET shop_name = ?, neighborhood = ?, currency_symbol = ?, pickup_window = ? WHERE id = 1'
      ).run(
        settings.shopName,
        settings.neighborhood,
        settings.currencySymbol,
        settings.pickupWindow
      );
      return settings;
    },

    listItems(): InventoryItem[] {
      const rows = db
        .prepare('SELECT * FROM inventory_items ORDER BY updated_at DESC, created_at DESC')
        .all() as Array<Record<string, unknown>>;
      return rows.map(mapRow);
    },

    getItemById(id: string): InventoryItem | null {
      const row = db
        .prepare('SELECT * FROM inventory_items WHERE id = ?')
        .get(id) as Record<string, unknown> | undefined;
      return row ? mapRow(row) : null;
    },

    createItem,
    createItemsBulk,

    updateItem(id: string, input: InventoryItemInput): InventoryItem | null {
      const existing = db
        .prepare('SELECT created_at FROM inventory_items WHERE id = ?')
        .get(id) as { created_at: string } | undefined;
      if (!existing) return null;

      const now = new Date().toISOString();
      db.prepare(`
        UPDATE inventory_items SET
          name = ?, quantity = ?, unit_price = ?, expiry_or_restock_date = ?,
          date_type = ?, category = ?, unit = ?, daily_sales_rate = ?,
          low_stock_threshold = ?, days_unsold = ?, updated_at = ?
        WHERE id = ?
      `).run(
        input.name,
        input.quantity,
        input.unitPrice,
        input.expiryOrRestockDate,
        input.dateType,
        input.category,
        input.unit,
        input.dailySalesRate,
        input.lowStockThreshold,
        input.daysUnsold,
        now,
        id
      );

      return { ...input, id, createdAt: existing.created_at, updatedAt: now };
    },

    deleteItem(id: string): boolean {
      const res = db
        .prepare('DELETE FROM inventory_items WHERE id = ?')
        .run(id);
      return Number(res.changes) > 0;
    },

    countItems(): number {
      const row = db
        .prepare('SELECT COUNT(*) AS cnt FROM inventory_items')
        .get() as { cnt: number };
      return Number(row.cnt);
    },

    close(): void {
      db.close();
    },
  };
}
