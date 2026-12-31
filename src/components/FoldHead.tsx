import type { ReactNode } from "react";

/** A section's name in the Threads pane, which folds what is under it. */
export function FoldHead({ open, count, onToggle, children }: { open: boolean; count?: number; onToggle: () => void; children: ReactNode }) {
  return (
    <h3 className="tp-group-title">
      <button type="button" className="tp-fold-head" aria-expanded={open} onClick={onToggle}>
        {children}
        {count !== undefined && <span className="tp-count"> · {count}</span>}
        <svg className="tp-fold" width="9" height="6" viewBox="0 0 9 6" aria-hidden="true">
          <path d="m1 1 3.5 3.5L8 1" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </h3>
  );
}
