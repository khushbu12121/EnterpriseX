import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { StatusBadge, ConfirmDialog, EmptyState, ErrorState } from '@/components/ui';
import { validateLines, toPayloadLines } from '@/components/order-lines';
import { money, titleCase } from '@/lib/format';
import { qs } from '@/lib/api';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/' }));

describe('UI components', () => {
  it('renders status badges with human labels', () => {
    render(<StatusBadge status="PENDING_APPROVAL" />);
    expect(screen.getByText('Pending Approval')).toBeInTheDocument();
  });

  it('confirm dialog calls onConfirm and is keyboard-dismissable', () => {
    const onConfirm = vi.fn(), onClose = vi.fn();
    render(<ConfirmDialog open title="Approve?" message="Sure?" confirmLabel="Approve" onConfirm={onConfirm} onClose={onClose} />);
    expect(screen.getByRole('dialog', { name: 'Approve?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(onConfirm).toHaveBeenCalledOnce();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('shows empty and safe error states (no stack traces)', () => {
    render(<><EmptyState title="No records found" /><ErrorState error={{ status: 403, message: 'Missing permission', requestId: 'req-1' }} /></>);
    expect(screen.getByText('No records found')).toBeInTheDocument();
    expect(screen.getByText('Access denied')).toBeInTheDocument();
    expect(screen.getByText(/req-1/)).toBeInTheDocument();
  });
});

describe('Client-side validation helpers', () => {
  it('flags missing products and non-positive / fractional quantities', () => {
    expect(validateLines([{ product_id: '', quantity: 1 }, { product_id: 3, quantity: 0 }, { product_id: 4, quantity: 1.5 }, { product_id: 5, quantity: 2 }]))
      .toEqual({ 0: 'Select a product', 1: 'Quantity must be a positive whole number', 2: 'Quantity must be a positive whole number' });
  });
  it('omits blank prices so the server applies catalogue defaults', () => {
    expect(toPayloadLines([{ product_id: 1, quantity: 2, unit_price: '' }, { product_id: 2, quantity: 1, unit_price: 99 }])).toEqual([{ product_id: 1, quantity: 2 }, { product_id: 2, quantity: 1, unit_price: 99 }]);
  });
  it('formats INR and labels', () => {
    expect(money(1234567.5)).toBe('₹12,34,567.50');
    expect(titleCase('PARTIALLY_RECEIVED')).toBe('Partially Received');
    expect(qs({ a: 1, b: '', c: undefined, d: 'x y' })).toBe('?a=1&d=x+y');
  });
});
