import { BAR_MARKER } from '@kitchen-table/domain';
import { cn } from '../lib/utils';

const COLORS = { green: 'bg-green-500', orange: 'bg-orange-500', red: 'bg-red-500' } as const;

/** Spending bar: it is 4/3 of the budget long, so the budget marker sits at 75%. */
export function BudgetBar({
  fill,
  status,
  label,
}: {
  /** 0..1 share of the bar that is filled. */
  fill: number;
  status: keyof typeof COLORS;
  label?: string;
}) {
  const pct = Math.round(Math.min(1, Math.max(0, fill)) * 100);
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      aria-label={label}
      className="relative h-3 overflow-hidden rounded-full bg-muted"
    >
      <div
        data-status={status}
        className={cn('h-full', COLORS[status])}
        style={{ width: `${pct}%` }}
      />
      <div
        data-testid="budget-marker"
        className="absolute inset-y-0 w-0.5 bg-foreground"
        style={{ left: `${BAR_MARKER * 100}%` }}
      />
    </div>
  );
}
