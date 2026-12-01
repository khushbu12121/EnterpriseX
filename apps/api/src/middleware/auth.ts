import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { pool, many, one } from '../db.js';
import { forbidden, unauthorized } from '../lib/errors.js';
import type { AuthUser } from '../lib/http.js';

// Role -> permission codes, loaded from DB (role_permissions) and cached briefly.
let permCache: { at: number; map: Map<string, string[]> } | null = null;
export async function permissionsForRole(role: string): Promise<string[]> {
  if (!permCache || Date.now() - permCache.at > 60_000) {
    const rows = await many<{ role_code: string; permission_code: string }>(pool, 'SELECT role_code, permission_code FROM role_permissions');
    const map = new Map<string, string[]>();
    for (const r of rows) map.set(r.role_code, [...(map.get(r.role_code) ?? []), r.permission_code]);
    permCache = { at: Date.now(), map };
  }
  return permCache.map.get(role) ?? [];
}
export function clearPermissionCache() { permCache = null; }

export function signAccessToken(u: { id: number; role_code: string; email: string }) {
  return jwt.sign({ sub: String(u.id), role: u.role_code, email: u.email, typ: 'access' }, config.jwtSecret, {
    expiresIn: config.accessTokenTtl as jwt.SignOptions['expiresIn'], issuer: 'enterprisex',
  });
}

export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  try {
    const header = req.header('authorization');
    if (!header?.startsWith('Bearer ')) throw unauthorized();
    let payload: jwt.JwtPayload;
    try {
      payload = jwt.verify(header.slice(7), config.jwtSecret, { issuer: 'enterprisex' }) as jwt.JwtPayload;
    } catch (e: any) {
      throw unauthorized(e?.name === 'TokenExpiredError' ? 'Access token expired' : 'Invalid access token');
    }
    if (payload.typ !== 'access') throw unauthorized('Invalid access token');
    const user = await one(pool,
      `SELECT id, email, full_name, role_code, department_id, warehouse_id, approval_limit, is_active FROM users WHERE id = $1`,
      [Number(payload.sub)]);
    if (!user || !user.is_active) throw unauthorized('User is inactive or no longer exists');
    const authUser: AuthUser = {
      id: user.id, email: user.email, full_name: user.full_name, role: user.role_code,
      department_id: user.department_id, warehouse_id: user.warehouse_id, approval_limit: user.approval_limit,
      permissions: await permissionsForRole(user.role_code),
    };
    req.user = authUser;
    next();
  } catch (e) {
    next(e);
  }
}

/** Require ANY of the listed permissions. */
export function requirePermission(...perms: string[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) return next(unauthorized());
    if (!perms.some((p) => req.user!.permissions.includes(p))) return next(forbidden(`Missing permission: ${perms.join(' or ')}`));
    next();
  };
}

export const can = (user: AuthUser | undefined, perm: string) => !!user?.permissions.includes(perm);
