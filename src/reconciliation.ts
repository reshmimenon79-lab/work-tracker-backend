export interface OrderRow {
  id: string;
  subcontractor: string;
  item: string;
  process: string;
  orderedQty: number;
  ratePerPiece: number;
  expectedDate: string;
  createdAt: string;
}

export interface LedgerEntryRow {
  id: string;
  orderId: string;
  type: 'DISPATCH' | 'RETURN' | 'REVERSAL';
  dcNumber: string | null;
  dispatchedQty: number;
  accepted: number;
  rejected: number;
  rework: number;
  scrap: number;
  reversedEntryId: string | null;
  reason: string | null;
  date: string;
  createdAt: string;
}

export type OrderStatus =
  | 'Open'
  | 'Partially Dispatched'
  | 'In Process'
  | 'Partially Returned'
  | 'Closed';

export function calculateReconciliation(order: OrderRow, entries: LedgerEntryRow[]) {
  let dispatchedQty = 0;
  let accepted = 0;
  let rejected = 0;
  let rework = 0;
  let scrap = 0;

  for (const entry of entries) {
    dispatchedQty += entry.dispatchedQty;
    accepted += entry.accepted;
    rejected += entry.rejected;
    rework += entry.rework;
    scrap += entry.scrap;
  }

  const returnedQty = accepted + rejected + rework + scrap;
  const pendingQty = dispatchedQty - returnedQty;
  const remainingToDispatch = order.orderedQty - dispatchedQty;

  let status: OrderStatus;
  if (dispatchedQty === 0) {
    status = 'Open';
  } else if (returnedQty === order.orderedQty && pendingQty === 0) {
    status = 'Closed';
  } else if (returnedQty > 0) {
    status = 'Partially Returned';
  } else if (dispatchedQty < order.orderedQty) {
    status = 'Partially Dispatched';
  } else {
    status = 'In Process';
  }

  const today = new Date().toLocaleDateString('en-CA');
  const isOverdue = status !== 'Closed' && order.expectedDate < today;

  const reversedIds = new Set(
    entries.filter((e) => e.reversedEntryId).map((e) => e.reversedEntryId!)
  );

  const timeline = entries.map((e) => ({
    ...e,
    total: e.type === 'RETURN' || e.type === 'REVERSAL'
      ? e.accepted + e.rejected + e.rework + e.scrap
      : 0,
    isReversed: reversedIds.has(e.id),
  }));

  return {
    id: order.id,
    subcontractor: order.subcontractor,
    item: order.item,
    process: order.process,
    orderedQty: order.orderedQty,
    ratePerPiece: order.ratePerPiece,
    dispatchedQty,
    returnedQty,
    pendingQty,
    remainingToDispatch,
    expectedDate: order.expectedDate,
    status,
    isOverdue,
    reconciliation: {
      sent: dispatchedQty,
      accepted,
      rejected,
      rework,
      scrap,
      pending: pendingQty,
    },
    entries: timeline,
  };
}