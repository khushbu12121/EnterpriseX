import { Router } from 'express';
import { pool, many } from '../../db.js';
import { asyncHandler, ok } from '../../lib/http.js';
import { requirePermission } from '../../middleware/auth.js';

export const usersRouter = Router();

usersRouter.get('/', requirePermission('user:read'), asyncHandler(async (_req, res) => {
  ok(res, await many(pool,
    `SELECT u.id, u.email, u.full_name, u.role_code, r.name AS role_name, d.name AS department_name, w.code AS warehouse_code,
       u.approval_limit, u.is_active, u.last_login_at FROM users u JOIN roles r ON r.code=u.role_code
     LEFT JOIN departments d ON d.id=u.department_id LEFT JOIN warehouses w ON w.id=u.warehouse_id ORDER BY u.id`));
}));

usersRouter.get('/roles', requirePermission('user:read'), asyncHandler(async (_req, res) => {
  ok(res, await many(pool,
    `SELECT r.*, COALESCE(array_agg(rp.permission_code ORDER BY rp.permission_code) FILTER (WHERE rp.permission_code IS NOT NULL), '{}') AS permissions
     FROM roles r LEFT JOIN role_permissions rp ON rp.role_code=r.code GROUP BY r.code ORDER BY r.code`));
}));

usersRouter.get('/departments', asyncHandler(async (_req, res) => {
  ok(res, await many(pool, 'SELECT * FROM departments ORDER BY name'));
}));
