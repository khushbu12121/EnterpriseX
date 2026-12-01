import type { Db } from '../../db.js';
import { one, many } from '../../db.js';
import { businessRule } from '../../lib/errors.js';
import { toCents } from '../../lib/money.js';
import { nextNumber } from '../../lib/numbering.js';
import { faults } from '../../lib/faults.js';

export interface JournalLineInput { accountCode: string; debit?: number; credit?: number; memo?: string }
export interface JournalInput {
  date?: string;
  description: string;
  sourceType: string;
  sourceId?: number | null;
  lines: JournalLineInput[];
  userId: number | null;
}

/** Pure validation shared by manual & automatic postings. */
export function validateJournalLines(lines: JournalLineInput[]) {
  const nonZero = lines.filter((l) => toCents(l.debit ?? 0) !== 0 || toCents(l.credit ?? 0) !== 0);
  if (nonZero.length < 2) throw businessRule('A journal entry needs at least two non-zero lines');
  for (const l of nonZero) {
    const d = toCents(l.debit ?? 0), c = toCents(l.credit ?? 0);
    if (d < 0 || c < 0) throw businessRule('Debit/credit amounts cannot be negative');
    if (d > 0 && c > 0) throw businessRule('A journal line cannot have both debit and credit');
  }
  const debit = nonZero.reduce((a, l) => a + toCents(l.debit ?? 0), 0);
  const credit = nonZero.reduce((a, l) => a + toCents(l.credit ?? 0), 0);
  if (debit !== credit) throw businessRule(`Journal entry is unbalanced: debit ${debit / 100} ≠ credit ${credit / 100}`, { debit: debit / 100, credit: credit / 100 });
  return { lines: nonZero, total: debit / 100 };
}

export async function findOpenPeriod(db: Db, date: string) {
  const p = await one(db, `SELECT * FROM financial_periods WHERE $1::date BETWEEN start_date AND end_date`, [date]);
  if (!p) throw businessRule(`No financial period defined for ${date}`);
  if (p.status !== 'OPEN') throw businessRule(`Financial period ${p.name} is closed; posting not allowed`);
  return p;
}

/** Posts a balanced journal entry inside the caller's transaction. */
export async function postJournal(db: Db, input: JournalInput) {
  if (faults.failJournalPostingFor.has(input.sourceType)) {
    throw new Error(`Injected fault: journal posting failed for ${input.sourceType}`);
  }
  const { lines, total } = validateJournalLines(input.lines);
  const date = input.date ?? new Date().toISOString().slice(0, 10);
  const period = await findOpenPeriod(db, date);
  const codes = [...new Set(lines.map((l) => l.accountCode))];
  const accounts = await many(db, 'SELECT id, code, is_active FROM accounts WHERE code = ANY($1)', [codes]);
  const byCode = new Map(accounts.map((a: any) => [a.code, a]));
  for (const code of codes) {
    const a: any = byCode.get(code);
    if (!a) throw businessRule(`Account ${code} does not exist`);
    if (!a.is_active) throw businessRule(`Account ${code} is inactive`);
  }
  const entryNo = await nextNumber(db, 'seq_journal');
  const entry = await one(db,
    `INSERT INTO journal_entries (entry_no, entry_date, period_id, description, source_type, source_id, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [entryNo, date, period.id, input.description, input.sourceType, input.sourceId ?? null, input.userId]);
  for (const l of lines) {
    await db.query(`INSERT INTO journal_lines (entry_id, account_id, debit, credit, memo) VALUES ($1,$2,$3,$4,$5)`,
      [entry.id, (byCode.get(l.accountCode) as any).id, l.debit ?? 0, l.credit ?? 0, l.memo ?? null]);
  }
  return { ...entry, total };
}
