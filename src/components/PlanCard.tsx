import { useEffect, useState } from "react";
import { elapsed } from "../lib/time";
import type { AgentTodo } from "../types";
import { StepMark } from "./AgentPlanSheet";

const SHOWN = 5;

/** A thread's checklist in the side panel: a card at the end of its conversation, a few steps around the one it is on. */
export function PlanCard({ todos }: { todos: AgentTodo[] }) {
  const [all, setAll] = useState(false);
  const done = todos.filter((t) => t.status === "completed").length;
  if (!todos.length || done === todos.length) return null;
  const at = todos.findIndex((t) => t.status === "in_progress");
  const now = at < 0 ? todos.findIndex((t) => t.status !== "completed") : at;
  const from = all || todos.length <= SHOWN ? 0 : Math.max(0, Math.min(now - 1, todos.length - SHOWN));
  return (
    <section className="pane-plan" aria-label={`Checklist, ${done} of ${todos.length} done`}>
      <ol>
        {(all ? todos : todos.slice(from, from + SHOWN)).map((t, i) => (
          <li key={from + i} className={`pane-plan-step ${t.status}`} aria-label={`${t.status === "completed" ? "Done" : t.status === "in_progress" ? "Doing" : "To do"}: ${t.content}`}>
            <StepMark status={t.status} />
            <span>{t.content}</span>
          </li>
        ))}
      </ol>
      {todos.length > SHOWN && (
        <button type="button" className="pane-plan-more" aria-expanded={all} onClick={() => setAll((v) => !v)}>
          {all ? "Show fewer" : `Show ${todos.length - SHOWN} more`}
        </button>
      )}
    </section>
  );
}

/** How long the turn has been going, counting on the working line. Not read out: it would be every second. */
export function Since({ at }: { at: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <span className="activity-since" aria-hidden>
      {elapsed(now - at)}
    </span>
  );
}
