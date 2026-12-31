import { ChevronDown, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';

/** Toggle for an optional form section; the content stays mounted while collapsed. */
export function Disclosure({
  id,
  label,
  summary,
  open,
  onToggle,
  tabIndex,
  children,
}: {
  id: string;
  label: string;
  /** Shown next to the label while collapsed. */
  summary?: string | null;
  open: boolean;
  onToggle: () => void;
  tabIndex?: number;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        tabIndex={tabIndex}
        onClick={onToggle}
        className="flex items-center gap-1 text-sm font-medium"
      >
        {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
        {label}
        {!open && summary && <span className="font-normal text-muted-foreground">· {summary}</span>}
      </button>
      <div id={id} hidden={!open} className="flex flex-col gap-3">
        {children}
      </div>
    </section>
  );
}
