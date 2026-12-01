// Single source of truth for roles & permissions; seeded into roles/permissions/role_permissions tables.
export const PERMISSIONS: Record<string, string> = {
  'dashboard:view': 'View executive dashboard',
  'vendor:read': 'View vendors', 'vendor:write': 'Create/edit/deactivate vendors',
  'customer:read': 'View customers', 'customer:write': 'Create/edit customers',
  'product:read': 'View products', 'product:write': 'Create/edit products & import CSV',
  'inventory:read': 'View stock & ledger', 'inventory:adjust': 'Post stock adjustments',
  'po:read': 'View purchase orders', 'po:create': 'Create/edit/submit purchase orders', 'po:approve': 'Approve/reject purchase orders',
  'po:send': 'Send approved POs to vendor', 'grn:create': 'Record goods receipts',
  'so:read': 'View sales orders', 'so:create': 'Create/confirm/cancel sales orders', 'so:fulfil': 'Fulfil (ship) sales orders',
  'invoice:read': 'View invoices', 'invoice:create_sales': 'Generate sales invoices', 'invoice:create_purchase': 'Record vendor invoices',
  'payment:read': 'View payments', 'payment:create': 'Record payments',
  'finance:read': 'View chart of accounts & journals', 'finance:write': 'Manage accounts & manual journals', 'period:manage': 'Open/close periods',
  'report:view': 'View reports & analytics', 'audit:read': 'View audit trail',
  'user:read': 'View users', 'integration:manage': 'Manage notifications, imports & integrations', 'incident:manage': 'Incident simulation lab',
};

export const ROLES: Record<string, { name: string; description: string; permissions: string[] }> = {
  ADMIN: { name: 'ERP Administrator', description: 'Full system access', permissions: Object.keys(PERMISSIONS) },
  PROCUREMENT_OFFICER: {
    name: 'Procurement Officer', description: 'Vendors and purchase orders',
    permissions: ['dashboard:view', 'vendor:read', 'vendor:write', 'product:read', 'product:write', 'inventory:read', 'po:read', 'po:create', 'po:send', 'invoice:read', 'report:view'],
  },
  WAREHOUSE_OPERATOR: {
    name: 'Warehouse Operator', description: 'Goods receipt, stock and shipments (own warehouse)',
    permissions: ['dashboard:view', 'product:read', 'inventory:read', 'inventory:adjust', 'po:read', 'grn:create', 'so:read', 'so:fulfil'],
  },
  SALES_USER: {
    name: 'Sales User', description: 'Customers, sales orders and sales invoices',
    permissions: ['dashboard:view', 'customer:read', 'customer:write', 'product:read', 'inventory:read', 'so:read', 'so:create', 'invoice:read', 'invoice:create_sales', 'report:view'],
  },
  FINANCE_OFFICER: {
    name: 'Finance Officer', description: 'Invoices, payments, journals and periods',
    permissions: ['dashboard:view', 'vendor:read', 'customer:read', 'product:read', 'inventory:read', 'po:read', 'so:read', 'invoice:read',
      'invoice:create_sales', 'invoice:create_purchase', 'payment:read', 'payment:create', 'finance:read', 'finance:write', 'period:manage', 'report:view', 'audit:read'],
  },
  DEPARTMENT_MANAGER: {
    name: 'Department Manager', description: 'Approves purchase orders within approval limit for own department',
    permissions: ['dashboard:view', 'vendor:read', 'product:read', 'inventory:read', 'po:read', 'po:approve', 'so:read', 'invoice:read', 'report:view', 'audit:read'],
  },
};
