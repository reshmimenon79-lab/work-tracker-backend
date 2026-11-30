import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from './app';
import { db, initDb } from './db';

describe('Job Work Tracking API', () => {
  beforeEach(() => {
    initDb();
    db.exec('DELETE FROM ledger_entries; DELETE FROM orders;');
  });

  it('rejects over-dispatch with 400 status', async () => {
    const orderRes = await request(app).post('/api/orders').send({
      subcontractor: 'Test Vendor',
      item: 'Shaft',
      process: 'Turning',
      orderedQty: 100,
      ratePerPiece: 10,
      expectedDate: '2026-12-30',
    });
    const orderId = orderRes.body.id;

    await request(app)
      .post(`/api/orders/${orderId}/dispatch`)
      .send({ dcNumber: 'DC-01', quantity: 60 })
      .expect(201);

    const overRes = await request(app)
      .post(`/api/orders/${orderId}/dispatch`)
      .send({ dcNumber: 'DC-02', quantity: 50 })
      .expect(400);

    expect(overRes.body.error).toContain('only 40');
  });

  it('rejects over-return with 400 status', async () => {
    const orderRes = await request(app).post('/api/orders').send({
      subcontractor: 'Test Vendor',
      item: 'Shaft',
      process: 'Turning',
      orderedQty: 100,
      ratePerPiece: 10,
      expectedDate: '2026-12-30',
    });
    const orderId = orderRes.body.id;

    await request(app)
      .post(`/api/orders/${orderId}/dispatch`)
      .send({ dcNumber: 'DC-01', quantity: 50 })
      .expect(201);

    const overReturn = await request(app)
      .post(`/api/orders/${orderId}/return`)
      .send({ accepted: 30, rejected: 15, rework: 10, scrap: 0 })
      .expect(400);

    expect(overReturn.body.error).toContain('50');
  });

  it('handles simultaneous return requests safely without exceeding pending quantity', async () => {
    const orderRes = await request(app).post('/api/orders').send({
      subcontractor: 'Test Vendor',
      item: 'Shaft',
      process: 'Turning',
      orderedQty: 100,
      ratePerPiece: 10,
      expectedDate: '2026-12-30',
    });
    const orderId = orderRes.body.id;

    await request(app)
      .post(`/api/orders/${orderId}/dispatch`)
      .send({ dcNumber: 'DC-01', quantity: 50 })
      .expect(201);

    const [res1, res2] = await Promise.all([
      request(app)
        .post(`/api/orders/${orderId}/return`)
        .send({ accepted: 30, rejected: 0, rework: 0, scrap: 0 }),
      request(app)
        .post(`/api/orders/${orderId}/return`)
        .send({ accepted: 30, rejected: 0, rework: 0, scrap: 0 }),
    ]);

    const statuses = [res1.status, res2.status].sort();
    expect(statuses).toEqual([201, 400]);

    const detail = await request(app).get(`/api/orders/${orderId}`).expect(200);
    expect(detail.body.pendingQty).toBe(20);
  });

  it('reverses an entry immutably and restores pending balance', async () => {
    const orderRes = await request(app).post('/api/orders').send({
      subcontractor: 'Test Vendor',
      item: 'Shaft',
      process: 'Turning',
      orderedQty: 100,
      ratePerPiece: 10,
      expectedDate: '2026-12-30',
    });
    const orderId = orderRes.body.id;

    await request(app)
      .post(`/api/orders/${orderId}/dispatch`)
      .send({ dcNumber: 'DC-01', quantity: 50 });

    const retRes = await request(app)
      .post(`/api/orders/${orderId}/return`)
      .send({ accepted: 20, rejected: 0, rework: 0, scrap: 0 })
      .expect(201);

    const returnEntryId = retRes.body.entries.find((e: any) => e.type === 'RETURN').id;

    const revRes = await request(app)
      .post(`/api/entries/${returnEntryId}/reverse`)
      .send({ reason: 'Wrong count entered' })
      .expect(201);

    expect(revRes.body.pendingQty).toBe(50);
    expect(revRes.body.entries).toHaveLength(3);
  });
});