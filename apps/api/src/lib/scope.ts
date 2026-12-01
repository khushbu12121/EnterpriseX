import type { AuthUser } from './http.js';
import { forbidden } from './errors.js';

/** Resource-level authorization: warehouse-bound users may only act on their own warehouse. */
export function assertWarehouseAccess(user: AuthUser, warehouseId: number) {
  if (user.role === 'ADMIN') return;
  if (user.warehouse_id !== null && user.warehouse_id !== warehouseId) {
    throw forbidden('You can only perform stock operations for your assigned warehouse');
  }
}

/** Department-bound approvers may only approve their own department's requests. */
export function assertDepartmentAccess(user: AuthUser, departmentId: number) {
  if (user.role === 'ADMIN') return;
  if (user.department_id !== departmentId) throw forbidden('You can only approve purchase orders for your own department');
}
