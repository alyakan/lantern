import { useEffect, useRef, useState } from "react";
import { usePopover } from "../lib/usePopover";
import { useChatState, useNodeActions } from "../lib/canvasContext";
import { modelChoicesFor } from "../lib/models";
import { providerChoicesForAgents, providerIdOf, providerName, useProviders } from "../lib/provider";
import type { NewWorker } from "../types";
import { Select } from "./Select";

const errText = (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : "That didn't work.");

const EMPTY: Form = { task: "", name: "", isolation: "worktree", model: null, provider: null };
interface Form {
  /** The whole brief: the area the thread owns and what to do in it. */
  task: string;
  name: string;
  isolation: NewWorker["isolation"];
  /** Null: the project's own model, which is also what "Default" in the list means. */
  model: string | null;
  /** Null: the main agent's own provider, as the backend defaults. */
  provider: string | null;
}

/**
 * "+ New thread": the user starts a thread themselves, without asking the coordinator to. A small form opens over the canvas
 * (the task, an optional name, where it works, and which model); the thread is started exactly as the coordinator's would be,
 * a full chat on the project's model with every tool but the thread tools, so whatever stops that (the limit on threads, no
 * git for a worktree) is said here, in the form.
 * `shown`: another control (the canvas's "⋯" menu) opens the form, so there is no button here and that decides when it is open.
 */
export function NewAgent({ main, shown }: { main: string; shown?: { open: boolean; setOpen: (open: boolean) => void } }) {
  const actions = useNodeActions();
  const [openOwn, setOpenOwn] = useState(false);
  const open = shown ? shown.open : openOwn;
  const setOpen = shown ? shown.setOpen : setOpenOwn;
  const [form, setForm] = useState<Form>(EMPTY);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // With more than one provider the thread can run on another one than its main agent: the provider comes first, and the
  // models listed are that provider's. Its own (the main agent's) is what it runs on if nothing is chosen.
  // (Not an endpoint the user set up: an agent running on one comes with mixed teams.)
  const all = useProviders();
  const agentProviders = providerChoicesForAgents(all.list);
  const providers = { list: agentProviders, multi: agentProviders.length > 1 };
  const own = providerIdOf(useChatState(main)?.provider);
  const provider = form.provider ?? own;
  const choices = modelChoicesFor(provider, providers.list.find((p) => p.id === provider)?.models ?? [], providerName(provider));
  const task = useRef<HTMLTextAreaElement>(null);
  const { box, button, id } = usePopover(open, () => !busy && setOpen(false), false);
  useEffect(() => {
    if (open) task.current?.focus();
  }, [open]);

  const set = (change: Partial<Form>) => setForm((f) => ({ ...f, ...change }));
  const submit = () => {
    if (busy) return;
    if (!form.task.trim()) {
      setProblem("Say what the thread should do.");
      task.current?.focus();
      return;
    }
    setBusy(true);
    setProblem(null);
    actions
      .spawn(main, { task: form.task.trim(), name: form.name.trim() || null, isolation: form.isolation, model: form.model, ...(provider !== own ? { provider } : {}) })
      .then(
        () => {
          setOpen(false);
          setForm(EMPTY);
        },
        (e) => setProblem(errText(e)),
      )
      .finally(() => setBusy(false));
  };

  return (
    <div className="canvas-team" ref={box}>
      {!shown && (
        <button ref={button} className="canvas-fit" aria-expanded={open} aria-haspopup="dialog" aria-controls={open ? id : undefined} title="Start a thread yourself" onClick={() => setOpen(!open)}>
          + New thread
        </button>
      )}
      {open && (
        <form
          id={id}
          className="new-agent canvas-overlay"
          role="dialog"
          aria-label="New thread"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <label>
            Task
            <textarea
              ref={task}
              rows={4}
              value={form.task}
              placeholder="The area it owns and what to do there. This is the brief it starts from."
              aria-required
              aria-invalid={!!problem && !form.task.trim()}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              onChange={(e) => set({ task: e.target.value })}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  submit();
                }
              }}
            />
          </label>
          <label>
            Name <span className="new-agent-optional">optional</span>
            <input value={form.name} maxLength={60} placeholder="Named from the task" onChange={(e) => set({ name: e.target.value })} />
          </label>
          <fieldset>
            <legend>Where it works</legend>
            <label className="new-agent-choice">
              <input type="radio" name="isolation" checked={form.isolation === "worktree"} onChange={() => set({ isolation: "worktree" })} />
              Own worktree
            </label>
            <label className="new-agent-choice">
              <input type="radio" name="isolation" checked={form.isolation === "shared"} onChange={() => set({ isolation: "shared" })} />
              Shared folder
            </label>
            <p className="new-agent-hint">Shared is for work that writes nothing: it reads your folder as it is.</p>
          </fieldset>
          {providers.multi && (
            <label>
              Runs on
              <Select value={provider} onChange={(v) => set({ provider: v, model: null })}>
                {providers.list.map((p) => (
                  <option key={p.id} value={p.id}>
                    {providerName(p.id)}
                    {p.id === own ? " · this chat's" : ""}
                  </option>
                ))}
              </Select>
            </label>
          )}
          <label>
            Model
            <Select value={form.model ?? ""} onChange={(v) => set({ model: v || null })}>
              {choices.map((m) => (
                <option key={m.value ?? "default"} value={m.value ?? ""}>
                  {m.label} · {m.hint}
                </option>
              ))}
            </Select>
          </label>
          {problem && (
            <p className="new-agent-problem" role="alert">
              {problem}
            </p>
          )}
          <div className="new-agent-actions">
            <button type="button" disabled={busy} onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="primary" disabled={busy}>
              {busy ? "Starting…" : "Start thread"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
