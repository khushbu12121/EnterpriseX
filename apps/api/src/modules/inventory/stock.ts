import type { Db } from '../../db.js';
import { one } from '../../db.js';
import { businessRule } from '../../lib/errors.js';

export interface StockMovementInput {
  productId: number;
  warehouseId: number;
  type: 'OPENING' | 'PURCHASE_RECEIPT' | 'SALES_SHIPMENT' | 'ADJUSTMENT' | 'RETURN';
  qtyIn?: number;
  qtyOut?: number;
  consumeReserved?: number; // for shipments of reserved stock
  unitCost: number;
  referenceType?: string;
  referenceId?: number;
  referenceNo?: string;
  reason?: string;
  userId: number | null;
}

/**
 * The ONLY code path that changes inventory quantities. Locks the inventory row,
 * applies the change and writes the ledger entry in the caller's transaction.
 */
export async function postStockMovement(db: Db, m: StockMovementInput) {
  const qtyIn = m.qtyIn ?? 0, qtyOut = m.qtyOut ?? 0;
  if (qtyIn < 0 || qtyOut < 0 || (qtyIn === 0) === (qtyOut === 0)) throw businessRule('Movement must be strictly inbound or outbound');
  await db.query('INSERT INTO inventory (product_id, warehouse_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [m.productId, m.warehouseId]);
  const inv = await one(db, 'SELECT quantity, reserved FROM inventory WHERE product_id=$1 AND warehouse_id=$2 FOR UPDATE', [m.productId, m.warehouseId]);
  const consume = m.consumeReserved ?? 0;
  const newQty = inv.quantity + qtyIn - qtyOut;
  const newReserved = inv.reserved - consume;
  if (newQty < 0) throw businessRule(`Insufficient stock: available ${inv.quantity}, requested ${qtyOut}`, { productId: m.productId, available: inv.quantity, requested: qtyOut });
  if (newReserved < 0) throw businessRule('Reserved quantity would become negative');
  if (newQty < newReserved) throw businessRule(`Cannot reduce stock below reserved quantity (${newReserved} reserved for confirmed orders)`, { reserved: newReserved, wouldBe: newQty });
  await db.query('UPDATE inventory SET quantity=$3, reserved=$4, updated_at=now() WHERE product_id=$1 AND warehouse_id=$2',
    [m.productId, m.warehouseId, newQty, newReserved]);
  return one(db,
    `INSERT INTO stock_movements (product_id, warehouse_id, movement_type, qty_in, qty_out, balance_after, unit_cost,
       reference_type, reference_id, reference_no, reason, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [m.productId, m.warehouseId, m.type, qtyIn, qtyOut, newQty, m.unitCost, m.referenceType ?? null, m.referenceId ?? null,
      m.referenceNo ?? null, m.reason ?? null, m.userId]);
}

export async function reserveStock(db: Db, productId: number, warehouseId: number, qty: number) {
  await db.query('INSERT INTO inventory (product_id, warehouse_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [productId, warehouseId]);
  const inv = await one(db, 'SELECT quantity, reserved FROM inventory WHERE product_id=$1 AND warehouse_id=$2 FOR UPDATE', [productId, warehouseId]);
  const available = inv.quantity - inv.reserved;
  if (qty > available) throw businessRule(`Insufficient stock for product ${productId}: available ${available}, requested ${qty}`, { productId, available, requested: qty });
  await db.query('UPDATE inventory SET reserved = reserved + $3, updated_at=now() WHERE product_id=$1 AND warehouse_id=$2', [productId, warehouseId, qty]);
}

export async function releaseReservation(db: Db, productId: number, warehouseId: number, qty: number) {
  await db.query('UPDATE inventory SET reserved = GREATEST(reserved - $3, 0), updated_at=now() WHERE product_id=$1 AND warehouse_id=$2', [productId, warehouseId, qty]);
}
