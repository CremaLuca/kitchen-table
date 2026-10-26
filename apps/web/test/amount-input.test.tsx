import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { AmountInput } from '../components/amount-input';

function Harness({ precision, initial = null }: { precision: number; initial?: bigint | null }) {
  const [value, setValue] = useState<bigint | null>(initial);
  return (
    <>
      <AmountInput aria-label="amount" precision={precision} value={value} onChange={setValue} />
      <output data-testid="minor">{value === null ? 'null' : value.toString()}</output>
      <button onClick={() => setValue(1234n)}>set</button>
    </>
  );
}

const minor = () => screen.getByTestId('minor').textContent;

describe('AmountInput', () => {
  it('reports minor units using the currency precision', async () => {
    render(<Harness precision={2} />);
    await userEvent.type(screen.getByLabelText('amount'), '12.5');
    expect(minor()).toBe('1250');
  });

  it('accepts a comma as the separator', async () => {
    render(<Harness precision={2} />);
    await userEvent.type(screen.getByLabelText('amount'), '3,07');
    expect(minor()).toBe('307');
  });

  it('refuses digits beyond the precision', async () => {
    render(<Harness precision={2} />);
    const input = screen.getByLabelText('amount');
    await userEvent.type(input, '1.234');
    expect(input).toHaveValue('1.23');
    expect(minor()).toBe('123');
  });

  it('allows no separator for zero-decimal currencies', async () => {
    render(<Harness precision={0} />);
    const input = screen.getByLabelText('amount');
    await userEvent.type(input, '10.5');
    expect(input).toHaveValue('105');
    expect(minor()).toBe('105');
  });

  it('supports many decimals without float errors', async () => {
    render(<Harness precision={10} />);
    await userEvent.type(screen.getByLabelText('amount'), '0.0000000001');
    expect(minor()).toBe('1');
  });

  it('rejects letters and, unless allowed, a minus sign', async () => {
    render(<Harness precision={2} />);
    const input = screen.getByLabelText('amount');
    await userEvent.type(input, '-a1');
    expect(input).toHaveValue('1');
  });

  it('is null while empty or incomplete', async () => {
    render(<Harness precision={2} initial={500n} />);
    const input = screen.getByLabelText('amount');
    expect(input).toHaveValue('5.00');
    await userEvent.clear(input);
    expect(minor()).toBe('null');
  });

  it('follows external value changes', async () => {
    render(<Harness precision={2} />);
    await userEvent.click(screen.getByText('set'));
    expect(screen.getByLabelText('amount')).toHaveValue('12.34');
  });
});
