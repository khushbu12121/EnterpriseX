import type { Db } from '../db.js';
const PREFIX: Record<string, string> = {
  seq_po: 'PO', seq_grn: 'GRN', seq_so: 'SO', seq_inv_sales: 'INV', seq_inv_purchase: 'PINV', seq_payment: 'PAY', seq_journal: 'JE',
};
export async function nextNumber(db: Db, seq: keyof typeof PREFIX | string): Promise<string> {
  const r = await db.query(`SELECT nextval('${seq}') AS n`);
  const year = new Date().getFullYear();
  return `${PREFIX[seq]}-${year}-${String(r.rows[0].n).padStart(5, '0')}`;
}
