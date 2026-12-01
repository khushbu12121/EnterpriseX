import { Router } from 'express';
import { z } from 'zod';
import { pool, one, many, withTransaction } from '../../db.js';
import { asyncHandler, ok, parse, paginationSchema, pageMeta, idParam, Where } from '../../lib/http.js';
import { notFound, businessRule } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { toCsv } from '../../lib/csv.js';
import { requirePermission } from '../../middleware/auth.js';
import { postJournal } from './posting.js';

export const financeRouter = Router();

/* Chart of accounts */
financeRouter.get('/accounts', requirePermission('finance:read'), asyncHandler(async (_req, res) => {
  ok(res, await many(pool,
    `SELECT a.*, COALESCE(SUM(l.debit),0) AS total_debit, COALESCE(SUM(l.credit),0) AS total_credit,
       CASE WHEN a.type IN ('ASSET','EXPENSE') THEN COALESCE(SUM(l.debit - l.credit),0) ELSE COALESCE(SUM(l.credit - l.debit),0) END AS balance
     FROM accounts a LEFT JOIN journal_lines l ON l.account_id=a.id GROUP BY a.id ORDER BY a.code`));
}));

financeRouter.post('/accounts', requirePermission('finance:write'), asyncHandler(async (req, res) => {
  const b = parse(z.object({
    code: z.string().trim().regex(/^\d{4}$/, 'Account code must be 4 digits'),
    name: z.string().trim().min(3).max(100),
    type: z.enum(['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE']),
  }), req.body);
  const a = await one(pool, 'INSERT INTO accounts (code, name, type) VALUES ($1,$2,$3) RETURNING *', [b.code, b.name, b.type]);
  await audit(pool, req, 'ACCOUNT_CREATED', 'ACCOUNT', a.id, b);
  ok(res, a, 201);
}));

financeRouter.patch('/accounts/:id/status', requirePermission('finance:write'), asyncHandler(async (req, res) => {
  const { id } = parse(idParam, req.params);
  const { is_active } = parse(z.object({ is_active: z.boolean() }), req.body);
  const acc = await one(pool, 'SELECT * FROM accounts WHERE id=$1', [id]);
  if (!acc) throw notFound('Account');
  if (acc.is_system && !is_active) throw businessRule('System accounts used by automatic postings cannot be deactivated');
  const a = await one(pool, 'UPDATE accounts SET is_active=$2 WHERE id=$1 RETURNING *', [id, is_active]);
  await audit(pool, req, is_active ? 'ACCOUNT_ACTIVATED' : 'ACCOUNT_DEACTIVATED', 'ACCOUNT', id);
  ok(res, a);
}));

/* Financial periods */
financeRouter.get('/periods', requirePermission('finance:read'), asyncHandler(async (_req, res) => {
  ok(res, await many(pool, `SELECT p.*, (SELECT COUNT(*)::int FROM journal_entries j WHERE j.period_id=p.id) AS entry_count FROM financial_periods p ORDER BY start_date DESC`));
}));

financeRouter.patch('/periods/:id', requirePermission('period:manage'), asyncHandler(async (req, res) => {
  const { id } = parse(idParam, req.params);
  const { status } = parse(z.object({ status: z.enum(['OPEN', 'CLOSED']) }), req.body);
  const p = await one(pool, 'UPDATE financial_periods SET status=$2 WHERE id=$1 RETURNING *', [id, status]);
  if (!p) throw notFound('Financial period');
  await audit(pool, req, status === 'CLOSED' ? 'PERIOD_CLOSED' : 'PERIOD_REOPENED', 'FINANCIAL_PERIOD', id, { name: p.name });
  ok(res, p);
}));

/* Journals */
const JOURNAL_SELECT = `SELECT je.*, fp.name AS period_name, u.full_name AS created_by_name,
  (SELECT COALESCE(SUM(debit),0) FROM journal_lines WHERE entry_id=je.id) AS total_debit,
  (SELECT COALESCE(SUM(credit),0) FROM journal_lines WHERE entry_id=je.id) AS total_credit
  FROM journal_entries je JOIN financial_periods fp ON fp.id=je.period_id LEFT JOIN users u ON u.id=je.created_by`;

financeRouter.get('/journals', requirePermission('finance:read'), asyncHandler(async (req, res) => {
  const q = parse(paginationSchema.extend({ sourceType: z.string().optional(), from: z.string().date().optional(), to: z.string().date().optional() }), req.query);
  const w = new Where();
  if (q.search) w.add('(je.entry_no ILIKE ? OR je.description ILIKE ?)', `%${q.search}%`, `%${q.search}%`);
  if (q.sourceType) w.add('je.source_type = ?', q.sourceType);
  if (q.from) w.add('je.entry_date >= ?', q.from);
  if (q.to) w.add('je.entry_date <= ?', q.to);
  const total = (await one(pool, `SELECT COUNT(*)::int n FROM journal_entries je ${w.sql}`, w.params)).n;
  const rows = await many(pool, `${JOURNAL_SELECT} ${w.sql} ORDER BY je.id DESC LIMIT ${w.next(q.pageSize)} OFFSET ${w.next((q.page - 1) * q.pageSize)}`, w.params);
  ok(res, rows, 200, pageMeta(q.page, q.pageSize, total));
}));

financeRouter.get('/journals/export.csv', requirePermission('finance:read'), asyncHandler(async (req, res) => {
  const q = parse(z.object({ from: z.string().date().optional(), to: z.string().date().optional() }), req.query);
  const rows = await many(pool,
    `SELECT je.entry_no, je.entry_date, je.description, je.source_type, je.source_id, a.code AS account_code, a.name AS account_name, l.debit, l.credit, l.memo
     FROM journal_lines l JOIN journal_entries je ON je.id=l.entry_id JOIN accounts a ON a.id=l.account_id
     WHERE ($1::date IS NULL OR je.entry_date >= $1) AND ($2::date IS NULL OR je.entry_date <= $2) ORDER BY je.id, l.id`, [q.from ?? null, q.to ?? null]);
  await audit(pool, req, 'JOURNALS_EXPORTED', 'JOURNAL', null, { rows: rows.length, from: q.from, to: q.to });
  res.setHeader('content-type', 'text/csv; charset=utf-8');
  res.setHeader('content-disposition', `attachment; filename="enterprisex-journal-export.csv"`);
  res.send(toCsv(rows, ['entry_no', 'entry_date', 'description', 'source_type', 'source_id', 'account_code', 'account_name', 'debit', 'credit', 'memo']));
}));

financeRouter.get('/journals/:id', requirePermission('finance:read'), asyncHandler(async (req, res) => {
  const { id } = parse(idParam, req.params);
  const je = await one(pool, `${JOURNAL_SELECT} WHERE je.id=$1`, [id]);
  if (!je) throw notFound('Journal entry');
  const lines = await many(pool, `SELECT l.*, a.code AS account_code, a.name AS account_name, a.type AS account_type FROM journal_lines l JOIN accounts a ON a.id=l.account_id WHERE l.entry_id=$1 ORDER BY l.id`, [id]);
  ok(res, { ...je, lines });
}));

const manualJournal = z.object({
  entry_date: z.string().date().optional(),
  description: z.string().trim().min(5).max(300),
  lines: z.array(z.object({
    account_code: z.string().trim().min(4).max(4),
    debit: z.coerce.number().min(0).default(0),
    credit: z.coerce.number().min(0).default(0),
    memo: z.string().max(200).optional(),
  })).min(2).max(50),
});

financeRouter.post('/journals', requirePermission('finance:write'), asyncHandler(async (req, res) => {
  const b = parse(manualJournal, req.body);
  const entry = await withTransaction(async (c) => {
    const e = await postJournal(c, {
      date: b.entry_date, description: b.description, sourceType: 'MANUAL', userId: req.user!.id,
      lines: b.lines.map((l) => ({ accountCode: l.account_code, debit: l.debit, credit: l.credit, memo: l.memo })),
    });
    await audit(c, req, 'JOURNAL_POSTED', 'JOURNAL', e.id, { entryNo: e.entry_no, total: e.total });
    return e;
  });
  ok(res, entry, 201);
}));

financeRouter.post('/journals/:id/reverse', requirePermission('finance:write'), asyncHandler(async (req, res) => {
  const { id } = parse(idParam, req.params);
  const { reason } = parse(z.object({ reason: z.string().trim().min(5).max(300) }), req.body);
  const result = await withTransaction(async (c) => {
    const je = await one(c, 'SELECT * FROM journal_entries WHERE id=$1 FOR UPDATE', [id]);
    if (!je) throw notFound('Journal entry');
    if (je.status === 'REVERSED') throw businessRule('Journal entry is already reversed');
    if (je.source_type !== 'MANUAL') throw businessRule('Only manual journals can be reversed directly; system postings are corrected via their business document');
    const lines = await many(c, 'SELECT l.*, a.code FROM journal_lines l JOIN accounts a ON a.id=l.account_id WHERE entry_id=$1', [id]);
    const rev = await postJournal(c, {
      description: `Reversal of ${je.entry_no}: ${reason}`, sourceType: 'REVERSAL', sourceId: id, userId: req.user!.id,
      lines: lines.map((l: any) => ({ accountCode: l.code, debit: l.credit, credit: l.debit, memo: `Reverse ${je.entry_no}` })),
    });
    await c.query(`UPDATE journal_entries SET reversal_of=$1 WHERE id=$2`, [id, rev.id]);
    await c.query(`UPDATE journal_entries SET status='REVERSED' WHERE id=$1`, [id]);
    await audit(c, req, 'JOURNAL_REVERSED', 'JOURNAL', id, { reversalEntry: rev.entry_no, reason });
    return rev;
  });
  ok(res, result, 201);
}));

financeRouter.get('/trial-balance', requirePermission('finance:read'), asyncHandler(async (_req, res) => {
  const rows = await many(pool,
    `SELECT a.code, a.name, a.type, COALESCE(SUM(l.debit),0) AS debit, COALESCE(SUM(l.credit),0) AS credit
     FROM accounts a LEFT JOIN journal_lines l ON l.account_id=a.id GROUP BY a.id HAVING COALESCE(SUM(l.debit),0) + COALESCE(SUM(l.credit),0) > 0 ORDER BY a.code`);
  const totals = rows.reduce((t: any, r: any) => ({ debit: t.debit + Math.round(r.debit * 100), credit: t.credit + Math.round(r.credit * 100) }), { debit: 0, credit: 0 });
  ok(res, { rows, totalDebit: totals.debit / 100, totalCredit: totals.credit / 100, balanced: totals.debit === totals.credit });
}));
