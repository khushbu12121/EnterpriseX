import { Router } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { pool, one, withTransaction } from '../../db.js';
import { config } from '../../config.js';
import { asyncHandler, ok, parse } from '../../lib/http.js';
import { unauthorized, AppError } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { authenticate, permissionsForRole, signAccessToken } from '../../middleware/auth.js';

export const authRouter = Router();

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

// Simple in-memory brute-force protection (per email). Documented limitation: per-instance only.
const failures = new Map<string, { count: number; until: number }>();
const MAX_FAILS = 8, LOCK_MS = 5 * 60_000;

async function issueTokens(user: any) {
  const refresh = randomBytes(32).toString('hex');
  await pool.query(
    `INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1,$2, now() + ($3 || ' days')::interval)`,
    [user.id, sha256(refresh), String(config.refreshTokenDays)],
  );
  return { accessToken: signAccessToken(user), refreshToken: refresh, tokenType: 'Bearer' };
}

const publicUser = async (u: any) => ({
  id: u.id, email: u.email, fullName: u.full_name, role: u.role_code, roleName: u.role_name,
  departmentId: u.department_id, warehouseId: u.warehouse_id, approvalLimit: u.approval_limit,
  permissions: await permissionsForRole(u.role_code),
});

const USER_SQL = `SELECT u.*, r.name AS role_name FROM users u JOIN roles r ON r.code = u.role_code`;

authRouter.post('/login', asyncHandler(async (req, res) => {
  const body = parse(z.object({ email: z.string().email().transform((s) => s.toLowerCase()), password: z.string().min(1).max(200) }), req.body);
  const f = failures.get(body.email);
  if (f && f.count >= MAX_FAILS && f.until > Date.now()) throw new AppError(429, 'TOO_MANY_ATTEMPTS', 'Too many failed attempts. Try again later.');
  const user = await one(pool, `${USER_SQL} WHERE u.email = $1`, [body.email]);
  const valid = user && user.is_active && (await bcrypt.compare(body.password, user.password_hash));
  if (!valid) {
    const cur = failures.get(body.email) ?? { count: 0, until: 0 };
    failures.set(body.email, { count: cur.count + 1, until: Date.now() + LOCK_MS });
    await audit(pool, req, 'LOGIN_FAILED', 'USER', null, { email: body.email });
    throw unauthorized('Invalid email or password');
  }
  failures.delete(body.email);
  await pool.query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
  await audit(pool, req, 'LOGIN', 'USER', user.id, {}, user.id);
  ok(res, { ...(await issueTokens(user)), user: await publicUser(user) });
}));

authRouter.post('/refresh', asyncHandler(async (req, res) => {
  const { refreshToken } = parse(z.object({ refreshToken: z.string().min(10) }), req.body);
  const result = await withTransaction(async (c) => {
    // Rotate: the old refresh token is revoked atomically (reuse is rejected)
    const row = await one(c, `UPDATE refresh_tokens SET revoked_at = now()
      WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now() RETURNING user_id`, [sha256(refreshToken)]);
    if (!row) throw unauthorized('Refresh token is invalid, expired or revoked');
    const user = await one(c, `${USER_SQL} WHERE u.id = $1 AND u.is_active`, [row.user_id]);
    if (!user) throw unauthorized('User is inactive');
    return user;
  });
  ok(res, { ...(await issueTokens(result)), user: await publicUser(result) });
}));

authRouter.post('/logout', authenticate, asyncHandler(async (req, res) => {
  const body = parse(z.object({ refreshToken: z.string().optional(), allDevices: z.boolean().optional() }), req.body ?? {});
  if (body.allDevices) await pool.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [req.user!.id]);
  else if (body.refreshToken) await pool.query('UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1 AND user_id = $2', [sha256(body.refreshToken), req.user!.id]);
  await audit(pool, req, 'LOGOUT', 'USER', req.user!.id);
  ok(res, { loggedOut: true });
}));

authRouter.get('/me', authenticate, asyncHandler(async (req, res) => {
  const user = await one(pool, `${USER_SQL} WHERE u.id = $1`, [req.user!.id]);
  ok(res, await publicUser(user));
}));
