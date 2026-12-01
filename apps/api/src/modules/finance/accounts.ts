// System account codes used by automatic postings
export const ACC = {
  BANK: '1100',
  AR: '1200',
  INVENTORY: '1300',
  INPUT_TAX: '1400',
  AP: '2000',
  GRNI: '2100',
  OUTPUT_TAX: '2200',
  EQUITY: '3000',
  RETAINED: '3100',
  SALES: '4000',
  COGS: '5000',
  INV_ADJ: '5100',
  OPEX: '5200',
  SUSPENSE: '9999',
} as const;

export const DEFAULT_ACCOUNTS: { code: string; name: string; type: string }[] = [
  { code: '1100', name: 'Bank - Current Account', type: 'ASSET' },
  { code: '1200', name: 'Accounts Receivable', type: 'ASSET' },
  { code: '1300', name: 'Inventory', type: 'ASSET' },
  { code: '1400', name: 'Input Tax Credit (GST)', type: 'ASSET' },
  { code: '2000', name: 'Accounts Payable', type: 'LIABILITY' },
  { code: '2100', name: 'Goods Received Not Invoiced', type: 'LIABILITY' },
  { code: '2200', name: 'Output Tax Payable (GST)', type: 'LIABILITY' },
  { code: '3000', name: "Owner's Capital", type: 'EQUITY' },
  { code: '3100', name: 'Retained Earnings', type: 'EQUITY' },
  { code: '4000', name: 'Sales Revenue', type: 'REVENUE' },
  { code: '5000', name: 'Cost of Goods Sold', type: 'EXPENSE' },
  { code: '5100', name: 'Inventory Adjustments', type: 'EXPENSE' },
  { code: '5200', name: 'Operating Expenses', type: 'EXPENSE' },
  { code: '9999', name: 'Suspense / Clearing', type: 'ASSET' },
];
