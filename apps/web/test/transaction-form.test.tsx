import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { TransactionForm } from '../components/transaction-form';
import { renderApp } from './render';

const show = () => renderApp(<TransactionForm onDone={() => undefined} />);

describe('TransactionForm conversion', () => {
  it('keeps amount, rate and destination amount in sync', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('tab', { name: 'Conversion' }));

    const amount = screen.getByLabelText('Amount');
    const rate = screen.getByLabelText('Rate');
    const destination = screen.getByLabelText('Destination amount');

    await user.type(amount, '100');
    await user.type(rate, '1.085');
    expect(destination).toHaveValue('108.50');

    await user.clear(destination);
    await user.type(destination, '200');
    expect(rate).toHaveValue('2');

    await user.clear(amount);
    await user.type(amount, '50');
    expect(destination).toHaveValue('100.00');
  });

  it('only enables save once the conversion is complete', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('tab', { name: 'Conversion' }));
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    await user.type(screen.getByLabelText('Amount'), '10');
    expect(save).toBeDisabled();
    await user.type(screen.getByLabelText('Destination amount'), '11');
    expect(save).toBeDisabled();
    await user.selectOptions(screen.getByLabelText('Account'), 'Main');
    expect(save).toBeEnabled();
  });

  it('starts with no account chosen', () => {
    show();
    expect(screen.getByLabelText('Account')).toHaveValue('');
  });

  it('starts as an expense and requires a destination account for transfers', async () => {
    const user = userEvent.setup();
    show();
    expect(screen.getByRole('tab', { name: 'Expense' })).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('tab', { name: 'Transfer' }));
    await user.selectOptions(screen.getByLabelText('Account'), 'Main');
    await user.type(screen.getByLabelText('Amount'), '5');
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    await user.selectOptions(screen.getByLabelText('To account'), 'Wallet');
    expect(save).toBeEnabled();
  });
});
