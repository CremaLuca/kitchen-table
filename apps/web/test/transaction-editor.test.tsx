import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { AddButton } from '../components/app-shell';
import { TransactionEditorProvider } from '../components/transaction-editor';
import { renderApp } from './render';

const setup = async () => {
  const user = userEvent.setup();
  renderApp(
    <TransactionEditorProvider>
      <AddButton />
    </TransactionEditorProvider>,
  );
  await user.keyboard('n');
  return user;
};

const editor = () => screen.getByRole('dialog', { name: 'Add transaction' });

describe('discard confirmation', () => {
  it('closes a clean form without asking', async () => {
    const user = await setup();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('asks on X when a field was filled', async () => {
    const user = await setup();
    await user.type(screen.getByLabelText('Notes'), 'hello');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('dialog', { name: 'Discard changes?' })).toBeInTheDocument();
  });

  it('asks on Esc, focuses the confirm button and discards on Enter', async () => {
    const user = await setup();
    await user.type(screen.getByLabelText('Notes'), 'hello');
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'Discard changes?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Yes, discard' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps the form when the prompt is dismissed with Esc', async () => {
    const user = await setup();
    await user.type(screen.getByLabelText('Notes'), 'hello');
    await user.keyboard('{Escape}');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Discard changes?' })).not.toBeInTheDocument();
    expect(editor()).toBeInTheDocument();
    expect(screen.getByLabelText('Notes')).toHaveValue('hello');
  });
});
