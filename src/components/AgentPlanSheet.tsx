import { useId, useState, type CSSProperties } from "react";
import type { AgentTodo } from "../types";

/** The current chat's checklist: one slim line over the composer (a saffron progress bar, the step now and the count),
 * which opens upward into a card sized to its steps. */
export function AgentPlanSheet({ todos }: { todos: AgentTodo[] }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const done = todos.filter((t) => t.status === "completed").length;
  const current = todos.find((t) => t.status === "in_progress") ?? todos.find((t) => t.status !== "completed");
  if (!todos.length || done === todos.length) return null;
  const now = current?.status === "in_progress" ? current.active_form || current.content : current?.content;

  return (
    <section className={`agent-plan${open ? " open" : ""}`} aria-label="Agent checklist">
      {/* The steps open above the line, so the line stays where it is, against the composer. */}
      <div id={id} className="agent-plan-details" aria-hidden={!open} inert={!open}>
        <ol className="agent-plan-steps">
          {todos.map((t, i) => (
            <li key={i} className={`agent-plan-step ${t.status}`} style={{ "--i": i } as CSSProperties} aria-label={`${t.status === "completed" ? "Done" : t.status === "in_progress" ? "Doing" : "To do"}: ${t.content}`}>
              <StepMark status={t.status} />
              <span className="agent-plan-text">{t.status === "in_progress" ? t.active_form || t.content : t.content}</span>
            </li>
          ))}
        </ol>
      </div>
      <button
        type="button"
        className="agent-plan-handle"
        aria-label={`Plan, ${done} of ${todos.length} done${now ? `, now: ${now}` : ""}`}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && open) { setOpen(false); e.stopPropagation(); }
        }}
      >
        <span className="agent-plan-bar" aria-hidden="true">
          <span className="agent-plan-fill" style={{ width: `${(done / todos.length) * 100}%` }} />
        </span>
        {/* Open, the card lists the step now itself, so the line keeps only the count. */}
        <span className="agent-plan-current" aria-hidden="true">{open ? "Plan" : now}</span>
        <span className="agent-plan-count" aria-hidden="true">{done} of {todos.length}</span>
        <svg className="agent-plan-chevron" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M2 6.5 5 3.5 8 6.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </section>
  );
}

export function StepMark({ status }: { status: AgentTodo["status"] }) {
  if (status === "completed")
    return (
      <svg className="agent-plan-mark" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
        <path d="M3.5 7.2 6 9.6 10.5 4.6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  return <span className="agent-plan-mark ring" aria-hidden="true" />;
}
