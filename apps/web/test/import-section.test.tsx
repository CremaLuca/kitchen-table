import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { post } = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('../lib/api', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  api: { POST: post },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { ImportSection } from '../components/settings/account';
import { renderApp } from './render';

const CSV =
  'datetime,type,source_account,source_currency,source_amount\r\n' +
  '2026-10-10T10:00:00Z,expense,Main,EUR,1.00\r\n' +
  'bad,expense,Main,EUR,2.00\r\n';

const report = (dryRun: boolean) => ({
  data: {
    dryRun,
    created: 1,
    skipped: 0,
    failed: [{ row: 3, code: 'invalid_datetime', message: 'Invalid date or time "bad"' }],
    entities: { accounts: [], categories: [], currencies: [], tags: [] },
  },
  response: { ok: true },
});

beforeEach(() => post.mockReset());

describe('ImportSection', () => {
  it('needs a file, then previews and imports, listing failed rows', async () => {
    post.mockResolvedValueOnce(report(true)).mockResolvedValueOnce(report(false));
    const user = userEvent.setup();
    renderApp(<ImportSection />);
    expect(screen.getByRole('button', { name: 'Preview' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Import' })).toBeDisabled();

    await user.upload(
      screen.getByLabelText('CSV file'),
      new File([CSV], 'transactions.csv', { type: 'text/csv' }),
    );
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    expect(await screen.findByText(/would be imported/)).toBeInTheDocument();
    expect(screen.getByText(/Row 3/)).toHaveTextContent('Invalid date or time');
    expect(post).toHaveBeenLastCalledWith(
      '/api/v1/transactions/import/preview',
      expect.objectContaining({
        body: CSV,
        params: {
          query: expect.objectContaining({ ownerType: 'user', ownerId: 'u1', duplicates: 'skip' }),
        },
      }),
    );

    await user.click(screen.getByRole('button', { name: 'Import' }));
    expect(await screen.findByText('Imported 1, skipped 0, failed 1.')).toBeInTheDocument();
    expect(post).toHaveBeenLastCalledWith('/api/v1/transactions/import', expect.anything());
    expect(screen.getByRole('button', { name: 'Download failed rows' })).toBeInTheDocument();
  });

  it('shows the error of a rejected file', async () => {
    post.mockResolvedValueOnce({
      error: { code: 'invalid_csv', message: 'Missing column: datetime' },
      response: { ok: false, status: 422, statusText: 'Unprocessable' },
    });
    const user = userEvent.setup();
    renderApp(<ImportSection />);
    await user.upload(screen.getByLabelText('CSV file'), new File(['a,b'], 'x.csv'));
    await user.click(screen.getByRole('button', { name: 'Import' }));
    expect(await screen.findByText(/Missing column|invalid_csv/)).toBeInTheDocument();
  });
});
