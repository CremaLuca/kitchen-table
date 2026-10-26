import type { AppDeps } from './context';
import { runRecurringReminders } from './services/notifications';

const HOUR_MS = 3_600_000;

/** Background work of a running server: one pass shortly after start, then hourly. Returns a stop function. */
export function startJobs(deps: AppDeps): () => void {
  const run = () =>
    void runRecurringReminders(deps).catch((err: unknown) =>
      deps.logger.warn({ err }, 'recurring reminder job failed'),
    );
  const first = setTimeout(run, 30_000);
  const timer = setInterval(run, HOUR_MS);
  // Never keep the process alive just for the jobs.
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
