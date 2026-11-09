import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

const status = (periodicity: string, start: string, end: string, rows: unknown[] = []) => ({
  periodicity,
  periodStart: start,
  periodEnd: end,
  rows,
});

const render = (rows: ReturnType<typeof row>[]) =>
  renderApp(<BudgetView />, (client) => {
    const owner = { ownerType: owners[0]!.ownerType, ownerId: owners[0]!.ownerId };
    client.setQueryData(keys.budget(owner), { periodicity: 'monthly', items: [], ...owner });
    client.setQueryData(keys.budgetStatus('2026-10-01', owner), {
      periodicity: 'monthly',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      rows,
    });
  });

describe('budget period', () => {
  it('steps a monthly budget by month', async () => {
    const user = userEvent.setup();
    renderApp(<BudgetView />, (client) => {
      const owner = { ownerType: owners[0]!.ownerType, ownerId: owners[0]!.ownerId };
      client.setQueryData(keys.budget(owner), { periodicity: 'monthly', items: [], ...owner });
      client.setQueryData(
        keys.budgetStatus('2026-10-01', owner),
        status('monthly', '2026-10-01', '2026-10-31'),
      );
      client.setQueryData(
        keys.budgetStatus('2026-09-01', owner),
        status('monthly', '2026-09-01', '2026-09-30', [row(null, 100)]),
      );
    });
    expect(screen.getByRole('heading', { name: 'October 2026' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Previous month' }));
    expect(screen.getByRole('heading', { name: 'September 2026' })).toBeInTheDocument();
    expect(await screen.findByText(/Remaining:/)).toBeInTheDocument();
  });

  it('steps a yearly budget by year', async () => {
    const user = userEvent.setup();
    renderApp(<BudgetView />, (client) => {
      const owner = { ownerType: owners[0]!.ownerType, ownerId: owners[0]!.ownerId };
      client.setQueryData(keys.budget(owner), { periodicity: 'yearly', items: [], ...owner });
      client.setQueryData(
        keys.budgetStatus('2026-01-01', owner),
        status('yearly', '2026-01-01', '2026-12-31'),
      );
      client.setQueryData(
        keys.budgetStatus('2025-01-01', owner),
        status('yearly', '2025-01-01', '2025-12-31', [row(null, 100)]),
      );
    });
    expect(screen.getByRole('heading', { name: '2026' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Previous year' }));
    expect(screen.getByRole('heading', { name: '2025' })).toBeInTheDocument();
    expect(await screen.findByText(/Remaining:/)).toBeInTheDocument();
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
