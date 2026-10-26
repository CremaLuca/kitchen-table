import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BudgetBar } from '../components/budget-bar';

const bar = () => screen.getByRole('progressbar');
const fillEl = () => bar().querySelector('[data-status]') as HTMLElement;

describe('BudgetBar', () => {
  it('puts the budget marker at 75%', () => {
    render(<BudgetBar fill={0.5} status="green" />);
    expect(screen.getByTestId('budget-marker').style.left).toBe('75%');
  });

  it('is empty at zero and full at one', () => {
    const { rerender } = render(<BudgetBar fill={0} status="green" />);
    expect(bar()).toHaveAttribute('aria-valuenow', '0');
    expect(fillEl().style.width).toBe('0%');
    rerender(<BudgetBar fill={1} status="red" />);
    expect(bar()).toHaveAttribute('aria-valuenow', '100');
    expect(fillEl().style.width).toBe('100%');
  });

  it('clamps out-of-range fills', () => {
    const { rerender } = render(<BudgetBar fill={1.4} status="red" />);
    expect(fillEl().style.width).toBe('100%');
    rerender(<BudgetBar fill={-0.2} status="green" />);
    expect(fillEl().style.width).toBe('0%');
  });

  it('colors by status', () => {
    const { rerender } = render(<BudgetBar fill={0.75} status="orange" />);
    expect(fillEl().className).toContain('bg-orange-500');
    rerender(<BudgetBar fill={0.7} status="green" />);
    expect(fillEl().className).toContain('bg-green-500');
    rerender(<BudgetBar fill={0.9} status="red" />);
    expect(fillEl().className).toContain('bg-red-500');
  });
});
