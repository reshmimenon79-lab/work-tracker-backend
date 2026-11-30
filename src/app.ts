import express from 'express';
import cors from 'cors';
import crypto from 'crypto';
import { z } from 'zod';
import { db } from './db';
import { calculateReconciliation, LedgerEntryRow, OrderRow } from './reconciliation';

export const app = express();
app.use(cors());
app.use(express.json());

const createOrderSchema = z.object({
  id: z.string().min(1).optional(),
  subcontractor: z.string().trim().min(1, 'Subcontractor is required'),
  item: z.string().trim().min(1, 'Item is required'),
  process: z.string().trim().min(1, 'Process is required'),
  orderedQty: z.number().int().positive('Ordered quantity must be a positive integer'),
  ratePerPiece: z.number().nonnegative('Rate per piece cannot be negative'),
  expectedDate: z.string().min(1, 'Expected return date is required'),
});

const dispatchSchema = z.object({
  dcNumber: z.string().trim().min(1, 'Delivery Challan number is required'),
  quantity: z.number().int().positive('Dispatch quantity must be greater than 0'),
  dispatchDate: z.string().optional(),
});

const returnSchema = z
  .object({
    accepted: z.number().int().min(0).default(0),
    rejected: z.number().int().min(0).default(0),
    rework: z.number().int().min(0).default(0),
    scrap: z.number().int().min(0).default(0),
    date: z.string().optional(),
  })
  .refine((d) => d.accepted + d.rejected + d.rework + d.scrap > 0, {
    message: 'Enter at least one returned quantity greater than 0',
  });

const reversalSchema = z.object({
  reason: z.string().trim().min(3, 'Reversal reason is required (min 3 characters)'),
});

// 1. GET /api/orders (supports ?status=...&subcontractor=...&overdue=true&search=...)
app.get('/api/orders', (req, res) => {
  const { status, subcontractor, overdue, search } = req.query;

  const orders = db.prepare('SELECT * FROM orders ORDER BY createdAt ASC').all() as OrderRow[];
  const allEntries = db.prepare('SELECT * FROM ledger_entries ORDER BY createdAt ASC').all() as LedgerEntryRow[];

  const entriesByOrder = new Map<string, LedgerEntryRow[]>();
  for (const entry of allEntries) {
    const list = entriesByOrder.get(entry.orderId) || [];
    list.push(entry);
    entriesByOrder.set(entry.orderId, list);
  }

  let results = orders.map((o) => calculateReconciliation(o, entriesByOrder.get(o.id) || []));

  if (status && typeof status === 'string' && status.toLowerCase() !== 'all') {
    results = results.filter((o) => o.status.toLowerCase() === status.toLowerCase());
  }
  if (subcontractor && typeof subcontractor === 'string') {
    results = results.filter((o) =>
      o.subcontractor.toLowerCase().includes(subcontractor.toLowerCase())
    );
  }
  if (overdue === 'true') {
    results = results.filter((o) => o.isOverdue);
  }
  if (search && typeof search === 'string') {
    const q = search.toLowerCase();
    results = results.filter(
      (o) =>
        o.id.toLowerCase().includes(q) ||
        o.item.toLowerCase().includes(q) ||
        o.subcontractor.toLowerCase().includes(q) ||
        o.process.toLowerCase().includes(q)
    );
  }

  res.json(results);
});

// 2. POST /api/orders
app.post('/api/orders', (req, res) => {
  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid input' });
    return;
  }

  const data = parsed.data;
  const id = data.id || `JW-${Math.floor(1000 + Math.random() * 9000)}`;
  const createdAt = new Date().toISOString();

  try {
    db.prepare(`
      INSERT INTO orders (id, subcontractor, item, process, orderedQty, ratePerPiece, expectedDate, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      data.subcontractor,
      data.item,
      data.process,
      data.orderedQty,
      data.ratePerPiece,
      data.expectedDate,
      createdAt
    );

    const created = db.prepare('SELECT * FROM orders WHERE id = ?').get(id) as OrderRow;
    res.status(201).json(calculateReconciliation(created, []));
  } catch (err: any) {
    if (err.code === 'SQLITE_CONSTRAINT_UNIQUE' || err.code === 'SQLITE_CONSTRAINT_PRIMARYKEY') {
      res.status(409).json({ error: 'Order ID already exists' });
      return;
    }
    res.status(500).json({ error: 'Failed to create order' });
  }
});

// 3. GET /api/orders/:id (Order Detail + Timeline + Live Reconciliation)
app.get('/api/orders/:id', (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id) as OrderRow | undefined;
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }

  const entries = db
    .prepare('SELECT * FROM ledger_entries WHERE orderId = ? ORDER BY createdAt ASC')
    .all(order.id) as LedgerEntryRow[];

  res.json(calculateReconciliation(order, entries));
});

// 4. POST /api/orders/:id/dispatch
app.post('/api/orders/:id/dispatch', (req, res) => {
  const parsed = dispatchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid dispatch data' });
    return;
  }

  const dispatchTx = db.transaction(() => {
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id) as OrderRow | undefined;
    if (!order) return { status: 404, body: { error: 'Order not found' } };

    const entries = db
      .prepare('SELECT * FROM ledger_entries WHERE orderId = ? ORDER BY createdAt ASC')
      .all(order.id) as LedgerEntryRow[];

    const summary = calculateReconciliation(order, entries);

    if (parsed.data.quantity > summary.remainingToDispatch) {
      return {
        status: 400,
        body: {
          error: `You can dispatch only ${summary.remainingToDispatch} more pieces.`,
        },
      };
    }

    const entryId = `DSP-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const date = parsed.data.dispatchDate || new Date().toLocaleDateString('en-CA');

    try {
      db.prepare(`
        INSERT INTO ledger_entries (id, orderId, type, dcNumber, dispatchedQty, date, createdAt)
        VALUES (?, ?, 'DISPATCH', ?, ?, ?, ?)
      `).run(entryId, order.id, parsed.data.dcNumber, parsed.data.quantity, date, now);
    } catch (err: any) {
      if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
        return { status: 409, body: { error: 'This Delivery Challan number already exists.' } };
      }
      throw err;
    }

    const updatedEntries = db
      .prepare('SELECT * FROM ledger_entries WHERE orderId = ? ORDER BY createdAt ASC')
      .all(order.id) as LedgerEntryRow[];

    return { status: 201, body: calculateReconciliation(order, updatedEntries) };
  });

  const result = dispatchTx.immediate();
  res.status(result.status).json(result.body);
});

// 5. POST /api/orders/:id/return (Concurrency-Safe via IMMEDIATE transaction)
app.post('/api/orders/:id/return', (req, res) => {
  const parsed = returnSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid return data' });
    return;
  }

  const returnTx = db.transaction(() => {
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id) as OrderRow | undefined;
    if (!order) return { status: 404, body: { error: 'Order not found' } };

    const entries = db
      .prepare('SELECT * FROM ledger_entries WHERE orderId = ? ORDER BY createdAt ASC')
      .all(order.id) as LedgerEntryRow[];

    const summary = calculateReconciliation(order, entries);
    const { accepted, rejected, rework, scrap } = parsed.data;
    const total = accepted + rejected + rework + scrap;

    if (total > summary.pendingQty) {
      return {
        status: 400,
        body: {
          error: `Only ${summary.pendingQty} pieces are pending for return.`,
        },
      };
    }

    const entryId = `RET-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const date = parsed.data.date || new Date().toLocaleDateString('en-CA');

    db.prepare(`
      INSERT INTO ledger_entries (id, orderId, type, accepted, rejected, rework, scrap, date, createdAt)
      VALUES (?, ?, 'RETURN', ?, ?, ?, ?, ?, ?)
    `).run(entryId, order.id, accepted, rejected, rework, scrap, date, now);

    const updatedEntries = db
      .prepare('SELECT * FROM ledger_entries WHERE orderId = ? ORDER BY createdAt ASC')
      .all(order.id) as LedgerEntryRow[];

    return { status: 201, body: calculateReconciliation(order, updatedEntries) };
  });

  const result = returnTx.immediate();
  res.status(result.status).json(result.body);
});

// 6. POST /api/entries/:entryId/reverse (Immutable Ledger Reversal)
app.post('/api/entries/:entryId/reverse', (req, res) => {
  const parsed = reversalSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reversal request' });
    return;
  }
  app.get('/', (_req, res) => {
  res.json({ status: 'ok', message: 'Job Work API running. Visit /api/orders' });
});

  const reverseTx = db.transaction(() => {
    const target = db
      .prepare('SELECT * FROM ledger_entries WHERE id = ?')
      .get(req.params.entryId) as LedgerEntryRow | undefined;

    if (!target) return { status: 404, body: { error: 'Ledger entry not found' } };
    if (target.type === 'REVERSAL') {
      return { status: 400, body: { error: 'Cannot reverse a reversal entry' } };
    }

    const alreadyReversed = db
      .prepare('SELECT id FROM ledger_entries WHERE reversedEntryId = ?')
      .get(target.id);
    if (alreadyReversed) {
      return { status: 409, body: { error: 'This entry has already been reversed' } };
    }

    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(target.orderId) as OrderRow;
    const entries = db
      .prepare('SELECT * FROM ledger_entries WHERE orderId = ? ORDER BY createdAt ASC')
      .all(order.id) as LedgerEntryRow[];
    const summary = calculateReconciliation(order, entries);

    // Prevent reversing a dispatch if those pieces have already been returned
    if (target.type === 'DISPATCH' && target.dispatchedQty > summary.pendingQty) {
      return {
        status: 400,
        body: {
          error: 'Cannot reverse dispatch because pieces have already been returned against it.',
        },
      };
    }

    const reversalId = `REV-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const date = new Date().toLocaleDateString('en-CA');

    db.prepare(`
      INSERT INTO ledger_entries (
        id, orderId, type, dispatchedQty, accepted, rejected, rework, scrap, reversedEntryId, reason, date, createdAt
      )
      VALUES (?, ?, 'REVERSAL', ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      reversalId,
      target.orderId,
      -target.dispatchedQty,
      -target.accepted,
      -target.rejected,
      -target.rework,
      -target.scrap,
      target.id,
      parsed.data.reason,
      date,
      now
    );

    const updatedEntries = db
      .prepare('SELECT * FROM ledger_entries WHERE orderId = ? ORDER BY createdAt ASC')
      .all(order.id) as LedgerEntryRow[];

    return { status: 201, body: calculateReconciliation(order, updatedEntries) };
  });

  const result = reverseTx.immediate();
  res.status(result.status).json(result.body);
});