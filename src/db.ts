import Database from 'better-sqlite3';
import path from 'path';
import crypto from 'crypto';

const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'jobwork.sqlite');
export const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function initDb() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      subcontractor TEXT NOT NULL,
      item TEXT NOT NULL,
      process TEXT NOT NULL,
      orderedQty INTEGER NOT NULL CHECK(orderedQty > 0),
      ratePerPiece REAL NOT NULL CHECK(ratePerPiece >= 0),
      expectedDate TEXT NOT NULL,
      createdAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ledger_entries (
      id TEXT PRIMARY KEY,
      orderId TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('DISPATCH', 'RETURN', 'REVERSAL')),
      dcNumber TEXT UNIQUE,
      dispatchedQty INTEGER NOT NULL DEFAULT 0,
      accepted INTEGER NOT NULL DEFAULT 0,
      rejected INTEGER NOT NULL DEFAULT 0,
      rework INTEGER NOT NULL DEFAULT 0,
      scrap INTEGER NOT NULL DEFAULT 0,
      reversedEntryId TEXT UNIQUE,
      reason TEXT,
      date TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (orderId) REFERENCES orders(id),
      FOREIGN KEY (reversedEntryId) REFERENCES ledger_entries(id)
    );
  `);
}

export function seedDb() {
  const count = db.prepare('SELECT COUNT(*) as count FROM orders').get() as { count: number };
  if (count.count > 0) return;

  const insertOrder = db.prepare(`
    INSERT INTO orders (id, subcontractor, item, process, orderedQty, ratePerPiece, expectedDate, createdAt)
    VALUES (@id, @subcontractor, @item, @process, @orderedQty, @ratePerPiece, @expectedDate, @createdAt)
  `);

  const insertEntry = db.prepare(`
    INSERT INTO ledger_entries (
      id, orderId, type, dcNumber, dispatchedQty, accepted, rejected, rework, scrap, reversedEntryId, reason, date, createdAt
    )
    VALUES (
      @id, @orderId, @type, @dcNumber, @dispatchedQty, @accepted, @rejected, @rework, @scrap, @reversedEntryId, @reason, @date, @createdAt
    )
  `);

  const now = new Date().toISOString();

  const seedTx = db.transaction(() => {
    // 1. Partially Returned
    insertOrder.run({
      id: 'JW-1001',
      subcontractor: 'ABC Engineering',
      item: 'Steel Shaft',
      process: 'Machining',
      orderedQty: 500,
      ratePerPiece: 25,
      expectedDate: '2026-12-05',
      createdAt: now,
    });
    insertEntry.run({
      id: 'DSP-1001',
      orderId: 'JW-1001',
      type: 'DISPATCH',
      dcNumber: 'DC-1001',
      dispatchedQty: 500,
      accepted: 0,
      rejected: 0,
      rework: 0,
      scrap: 0,
      reversedEntryId: null,
      reason: null,
      date: '2026-11-25',
      createdAt: now,
    });
    insertEntry.run({
      id: 'RET-1001',
      orderId: 'JW-1001',
      type: 'RETURN',
      dcNumber: null,
      dispatchedQty: 0,
      accepted: 185,
      rejected: 5,
      rework: 8,
      scrap: 2,
      reversedEntryId: null,
      reason: null,
      date: '2026-11-28',
      createdAt: now,
    });

    // 2. In Process
    insertOrder.run({
      id: 'JW-1002',
      subcontractor: 'Precision Works',
      item: 'Aluminium Housing',
      process: 'Drilling',
      orderedQty: 300,
      ratePerPiece: 40,
      expectedDate: '2026-12-10',
      createdAt: now,
    });
    insertEntry.run({
      id: 'DSP-1002',
      orderId: 'JW-1002',
      type: 'DISPATCH',
      dcNumber: 'DC-1002',
      dispatchedQty: 300,
      accepted: 0,
      rejected: 0,
      rework: 0,
      scrap: 0,
      reversedEntryId: null,
      reason: null,
      date: '2026-11-27',
      createdAt: now,
    });

    // 3. Partially Dispatched & Overdue
    insertOrder.run({
      id: 'JW-1003',
      subcontractor: 'Metro Industries',
      item: 'Steel Plate',
      process: 'Cutting',
      orderedQty: 200,
      ratePerPiece: 15,
      expectedDate: '2026-11-20',
      createdAt: now,
    });
    insertEntry.run({
      id: 'DSP-1003',
      orderId: 'JW-1003',
      type: 'DISPATCH',
      dcNumber: 'DC-1003',
      dispatchedQty: 100,
      accepted: 0,
      rejected: 0,
      rework: 0,
      scrap: 0,
      reversedEntryId: null,
      reason: null,
      date: '2026-11-15',
      createdAt: now,
    });

    // 4. Open
    insertOrder.run({
      id: 'JW-1004',
      subcontractor: 'Global Components',
      item: 'Metal Bracket',
      process: 'Welding',
      orderedQty: 150,
      ratePerPiece: 30,
      expectedDate: '2026-12-15',
      createdAt: now,
    });
  });

  seedTx();
}