import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../components/owner-select', async () => {
  const { owners } = await import('./render');
  return {
    OwnerSelect: () => null,
    useOwnerChoice: () => ({ owners, current: owners[0], choose: () => undefined }),
  };
});
vi.mock('../lib/datetime', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  todayIn: () => '2026-10-25',
}));

import { BudgetView } from '../components/budget-view';
import { keys } from '../lib/queries';
import { owners, renderApp } from './render';

const row = (categoryId: string | null, spent: number) => ({
  categoryId,
  parentId: null,
  currency: 'EUR',
  budget: '10000',
  spent: String(spent),
  remaining: String(10000 - spent),
  status: 'green',
  fill: 0.5,
});

const render = (rows: ReturnType<typeof row>[]) =>
  renderApp(<BudgetView />, (client) => {
    const owner = { ownerType: owners[0]!.ownerType, ownerId: owners[0]!.ownerId };
    client.setQueryData(keys.budget(owner), { periodicity: 'monthly', items: [], ...owner });
    client.setQueryData(keys.budgetStatus('2026-10-25', owner), {
      periodicity: 'monthly',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      rows,
    });
  });

describe('budget view', () => {
  it('shows the remaining amount while within the limit', () => {
    render([row(null, 10000)]);
    expect(screen.getByText(/Remaining:/)).toBeInTheDocument();
    expect(screen.queryByText(/Exceeded:/)).not.toBeInTheDocument();
  });

  it('shows the positive exceeded amount when over the limit', () => {
    render([row(null, 12550)]);
    expect(screen.getByText(/Exceeded:/)).toHaveTextContent('Exceeded: 25.50 EUR');
    expect(screen.queryByText(/Remaining:/)).not.toBeInTheDocument();
  });
});
