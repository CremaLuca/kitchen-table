import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { AddButton } from '../components/app-shell';
import { TransactionEditorProvider } from '../components/transaction-editor';
import { renderApp } from './render';

const setup = () =>
  renderApp(
    <TransactionEditorProvider>
      <input aria-label="Field" />
      <AddButton />
    </TransactionEditorProvider>,
  );

describe('add transaction shortcut', () => {
  it('opens the editor on N and advertises the key', async () => {
    const user = userEvent.setup();
    setup();
    expect(screen.getByRole('button', { name: 'Add transaction' })).toHaveAttribute(
      'aria-keyshortcuts',
      'N',
    );
    await user.keyboard('n');
    expect(screen.getByRole('dialog', { name: 'Add transaction' })).toBeInTheDocument();
  });

  it('ignores N while typing in a field', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByLabelText('Field'));
    await user.keyboard('n');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('ignores N with a modifier', async () => {
    const user = userEvent.setup();
    setup();
    await user.keyboard('{Control>}n{/Control}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('ignores N while a dialog is open', async () => {
    const user = userEvent.setup();
    setup();
    await user.keyboard('n');
    const dialog = screen.getByRole('dialog');
    await user.keyboard('n');
    expect(screen.getAllByRole('dialog')).toEqual([dialog]);
  });
});
