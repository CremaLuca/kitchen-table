import type { QueryClient } from '@tanstack/react-query';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { CategoryPicker } from '../components/category-picker';
import { keys } from '../lib/queries';
import type { Category } from '../lib/types';
import { renderApp, settings } from './render';

const category = (
  id: string,
  name: string,
  parentId: string | null = null,
  sortOrder = 0,
): Category => ({
  id,
  ownerType: 'user',
  ownerId: 'u1',
  kind: 'expense',
  name,
  parentId,
  sortOrder,
  system: false,
  capabilities: { write: true, manage: true },
  updatedAt: settings.updatedAt,
});

// API order: custom sortOrder, not alphabetical
const seed = (client: QueryClient) =>
  client.setQueryData(keys.categories, [
    category('fun', 'Fun', null, 0),
    category('food', 'Food', null, 1),
    category('groceries', 'Groceries', 'food', 0),
    category('eating-out', 'Eating out', 'food', 1),
  ]);

function Harness({ initial = '' }: { initial?: string }) {
  const [id, setId] = useState(initial);
  return (
    <>
      <CategoryPicker kind="expense" value={id} onChange={setId} />
      <output>{id}</output>
    </>
  );
}

describe('category picker', () => {
  it('lists each category followed by its sub-categories', () => {
    renderApp(<Harness />, seed);
    const options = within(screen.getByLabelText('Category')).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual([
      'None',
      'Fun',
      'Food',
      'Food › Groceries',
      'Food › Eating out',
    ]);
  });

  it('chooses a sub-category or the parent alone', async () => {
    const user = userEvent.setup();
    renderApp(<Harness />, seed);
    const select = screen.getByLabelText('Category');
    await user.selectOptions(select, 'Food › Groceries');
    expect(screen.getByRole('status')).toHaveTextContent('groceries');
    await user.selectOptions(select, 'Food');
    expect(screen.getByRole('status')).toHaveTextContent(/^food$/);
    await user.selectOptions(select, 'None');
    expect(screen.getByRole('status')).toHaveTextContent('');
  });

  it('shows the current sub-category as selected', () => {
    renderApp(<Harness initial="eating-out" />, seed);
    expect(screen.getByLabelText('Category')).toHaveDisplayValue('Food › Eating out');
  });
});
