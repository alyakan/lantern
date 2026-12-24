import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useDismiss } from "../lib/useDismiss";
import { Md } from "./Md";
import type { ChatItem } from "../store";
import { DockedPrompt, QuestionCard, type AskedBy } from "./QuestionCard";
import { QUESTION_TOOL } from "../lib/questions";
import { BASH_KEYS, describeRule, isChainedExact, newRule, RULE_PROVIDERS, RULE_SCOPES, ruleChoices, ruleChoicesForCalls, sshRuleHost } from "../lib/permissionRules";
import { providerName } from "../lib/provider";
import type { NewRule } from "../types";
import { KNOBS_TOOL, VARIATIONS_TOOL } from "../lib/shape";
import { VariationsCard } from "./VariationsCard";
import { KnobsCard } from "./KnobsCard";
import { useRequestCopy } from "./CardCopy";
import { PaneContext, useInKeyPane } from "../lib/pane";

type PermissionItem = Extract<ChatItem, { type: "permission" }>;

/** The tool plan mode ends with; its request carries the plan for the user to approve. */
export const PLAN_TOOL = "ExitPlanMode";
/** Debug mode's request to reproduce the bug (from Lantern's own MCP tool). */
export const REPRODUCE_TOOL = "Reproduce";
/** Claude's request for approval of one named action (from Lantern's own MCP tool, request_approval). */
export const APPROVAL_TOOL = "Approval";

/**
 * Whether ⌘⏎ (Ctrl+Enter elsewhere) pressed now allows the docked request: never from a field or an editor (where the chord
 * means something of its own), nor with a dialog or menu open over the chat.
 */
function allowChord(e: KeyboardEvent): boolean {
  if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.repeat || e.defaultPrevented) return false;
  const t = document.activeElement;
  if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || (t as HTMLElement | null)?.isContentEditable) return false;
  // Only from the page, the card itself or the chat: the places Escape denies from (ChatView).
  if (t && t !== document.body && !t.closest(".permission-dock, .chat-wrap")) return false;
  return !document.querySelector('dialog[open], [role="dialog"], [aria-modal="true"], [role="menu"]');
}

/**
 * How long a docked request must have been in sight before ⌘⏎ allows it: a chord pressed for something else as it came in
 * (it replaces the message box, so the keys land on the page) doesn't answer it.
 */
export const ALLOW_ARRIVE_MS = 800;

/** `remember`: an "Always allow…" choice, saved as a rule before the request is answered. */
type Decide = (id: string, allow: boolean, note?: string, answered?: Record<string, unknown>, remember?: NewRule) => void;

/**
 * A request that waits where the chat's message box is while it is unanswered (see App): Claude's question, and Claude's ask
 * to use a tool. A plan, a reproduction, a named approval and another agent's request stay in the stream: they carry more
 * than fits there.
 */
export function docksInPlaceOfBox(item: PermissionItem): boolean {
  if (item.decision !== null) return false;
  if (item.toolName === QUESTION_TOOL) return true;
  if (item.provider && item.provider !== "claude") return false;
  return ![PLAN_TOOL, REPRODUCE_TOOL, APPROVAL_TOOL, VARIATIONS_TOOL, KNOBS_TOOL].includes(item.toolName);
}

/** `from`: the thread asking, for its question shown in its lead's chat. */
export function PermissionCard({ item, onDecide, docked = false, from }: { item: PermissionItem; onDecide: Decide; docked?: boolean; from?: AskedBy }) {
  // A question is the same card whichever agent asks it (Antigravity's come as a form, which Lantern turns into this). It
  // allows nothing: its answers go back as words.
  if (item.toolName === QUESTION_TOOL) return <QuestionCard item={item} onDecide={onDecide} docked={docked} from={from} />;
  // Its own kind of card for a chat on another agent than Claude Code, chosen by which agent the chat runs, not by the request.
  if (item.provider && item.provider !== "claude") return <ProviderCard item={item} onDecide={onDecide} />;
  if (item.toolName === PLAN_TOOL) return <PlanCard item={item} onDecide={onDecide} />;
  if (item.toolName === REPRODUCE_TOOL) return <ReproduceCard item={item} onDecide={onDecide} />;
  if (item.toolName === APPROVAL_TOOL) return <ApprovalCard item={item} onDecide={onDecide} />;
  if (item.toolName === VARIATIONS_TOOL) return <VariationsCard item={item} onDecide={onDecide} />;
  if (item.toolName === KNOBS_TOOL) return <KnobsCard item={item} onDecide={onDecide} />;
  return <ToolCard item={item} onDecide={onDecide} docked={docked} />;
}

/** A small chevron pointing down, drawn to sit beside a button's words. */
function Chevron() {
  return (
    <svg className="chevron-down" width="9" height="9" viewBox="0 0 10 10" aria-hidden="true">
      <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * One rule in the menu. Its text clamps to two lines inside the row, wrapped anywhere (a path has no spaces), and the row's
 * title holds all of it. A chain of commands is named as the exact command, the long text under that name.
 */
function RuleRow({ rule, onClick }: { rule: ReturnType<typeof ruleChoices>[number]; onClick: () => void }) {
  const full = describeRule(rule);
  // aria-label: the one name the row has had, whole, however it is laid out.
  if (isChainedExact(rule) && rule.kind === "exact") {
    return (
      <button className="always-rule" title={full} aria-label={full} onClick={onClick}>
        <span className="always-rule-kind">This exact command</span>
        <span className="always-clamp">{rule.text}</span>
      </button>
    );
  }
  return (
    <button className="always-rule" title={full} aria-label={full} onClick={onClick}>
      <span className="always-clamp">{full}</span>
    </button>
  );
}

/** The menu of rules, in both scopes: "This chat" lasts as long as the chat does, "This folder" is saved. */
function AlwaysMenu({ id, choices, menu, onDecide }: { id: string; choices: ReturnType<typeof ruleChoices>; menu: React.RefObject<HTMLDivElement | null>; onDecide: Decide }) {
  const ssh = choices.find((r) => r.kind === "prefix" && sshRuleHost(r.text));
  return (
    <div className="always-menu" ref={menu}>
      {RULE_SCOPES.map(([scope, heading]) => (
        <div key={scope} role="group" aria-label={heading} className="always-group">
          <div className="always-heading">{heading}</div>
          {choices.map((rule) => (
            <RuleRow key={describeRule(rule)} rule={rule} onClick={() => onDecide(id, true, undefined, undefined, newRule(scope, rule))} />
          ))}
        </div>
      ))}
      {ssh && ssh.kind === "prefix" && <div className="always-note">{ssh.text} … allows any command on that machine, not only this one.</div>}
    </div>
  );
}

/** What the card says Claude wants: to run a command, or to use another tool by name. */
const wants = (tool: string) => (tool === "Bash" ? "run" : `use ${tool}`);

/**
 * Always allow's button (it opens the menu of rules), named after the rule most would pick: a command's first two words
 * ("Always allow git push"), else plain "Always allow".
 */
function alwaysLabel(choices: ReturnType<typeof ruleChoices>) {
  // Not an ssh host's: that one allows anything run there, so it is never what the button is named after.
  const two = choices.find((r) => r.kind === "prefix" && r.text.includes(" ") && !sshRuleHost(r.text));
  return two && two.kind === "prefix" ? `Always allow ${two.text}` : "Always allow";
}

// Any other tool: Allow or Deny, Always allow… for a rule that covers this kind of call from now on, and Reply instead, which
// denies with your words as the reason, so Claude reads what to do instead.
//
// `docked`: shown where the message box is. ⌘⏎ allows and Escape denies (ChatView), except that in a thread beside its chat
// Escape only goes back to the list. No button takes the focus: the card replaces the message box, so a plain Enter typed
// there, by someone who didn't see it come in, must never run the command. (A thread opened while it asks hands the keys
// to the card itself, not to a button: focusPane.)
function ToolCard({ item, onDecide, docked = false }: { item: PermissionItem; onDecide: Decide; docked?: boolean }) {
  const [menuOpen, setMenuOpen] = useState(false);
  // Escape or a press elsewhere closes Always allow… (and that Escape doesn't also deny the card).
  const menu = useRef<HTMLDivElement>(null);
  useDismiss(menuOpen, menu, () => setMenuOpen(false));
  const dockedHere = useContext(DockedPrompt);
  const mine = useInKeyPane();
  const beside = useContext(PaneContext) === "side";
  const [replying, setReplying] = useState(false);
  const [reply, setReply] = useState("");
  const pending = item.decision === null;
  const shownAt = useRef(0);
  useEffect(() => {
    if (docked && pending) shownAt.current = Date.now();
  }, [docked, pending]);
  useEffect(() => {
    if (!docked || !pending || replying) return;
    const onKey = (e: KeyboardEvent) => {
      if (Date.now() - shownAt.current < ALLOW_ARRIVE_MS || !mine() || !allowChord(e)) return;
      e.preventDefault();
      onDecide(item.id, true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [docked, pending, replying, item.id, onDecide]);
  const detail = describeInput(item.input);
  const copy = useRequestCopy(item);
  /** A decided request's one line, which still gives the whole request on a right-click. */
  const done = (kind: string, line: ReactNode) => (
    <>
      <div className={`permission-done ${kind}`} {...copy.handlers}>
        {line}
      </div>
      {copy.node}
    </>
  );
  if (item.decision !== null && item.autoRule) {
    return done(
      "allowed auto",
      <>
        <span className="decision">Allowed by your rule:</span> {describeRule(item.autoRule.rule)}
        <span className="permission-done-detail"> · {detail.split("\n")[0]}</span>
      </>,
    );
  }
  // Decided by the chat's own Auto on its endpoint's model: who decided and why, then what it was.
  if (item.decision !== null && item.judged) {
    const allowed = item.decision === "allowed";
    return done(
      `${item.decision} auto`,
      <>
        <span className="decision">
          {allowed ? "Allowed" : "Denied"} by {item.judged.by}:
        </span>{" "}
        {item.judged.reason}
        <span className="permission-done-detail">
          {" "}
          · {item.toolName} · {detail.split("\n")[0]}
        </span>
      </>,
    );
  }
  if (item.decision !== null) {
    const allowed = item.decision === "allowed";
    return done(
      `${item.withdrawn ? "withdrawn" : item.decision}`,
      <>
        <span className="decision">{item.withdrawn ? "Not answered" : allowed ? "✓ Allowed" : "✕ Denied"}</span> {item.toolName}
        <span className="permission-done-detail"> · {detail.split("\n")[0]}</span>
      </>,
    );
  }
  // In the stream while the same request waits where the message box is: a line pointing to it.
  if (!docked && dockedHere === item.id) {
    return (
      <div className="question-pointer" role="note">
        Claude wants to {wants(item.toolName)} below
      </div>
    );
  }
  const choices = ruleChoices(item.toolName, item.input);
  const input = item.input && typeof item.input === "object" ? (item.input as Record<string, unknown>) : {};
  // A command's own line on what it does, as Claude wrote it: only on a request shaped as Bash's own (one carrying other fields
  // poses as something else, and shows nothing more than its command).
  const bashShaped = item.toolName === "Bash" && Object.keys(input).every((k) => BASH_KEYS.includes(k));
  const what = bashShaped ? field(input, "description") : "";
  const sendReply = () => {
    const words = reply.trim();
    if (words) onDecide(item.id, false, words);
  };
  return (
    <>
    <div className={`permission tool-ask${item.toolName === "Bash" ? " bash" : ""}${docked ? " permission-dock" : ""}`} {...copy.handlers}>
      <div className="permission-head">
        <span className="permission-eyebrow">Claude wants to {wants(item.toolName)}</span>
        {item.toolName === "Bash" && <span className="permission-meta">Bash</span>}
        {copy.button}
      </div>
      <pre className="permission-detail">{detail}</pre>
      {what && <div className="permission-what">{what}</div>}
      {replying ? (
        <div className="permission-reply">
          <textarea
            autoFocus
            rows={2}
            aria-label="Your reply"
            placeholder="Say what Claude should do instead"
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                sendReply();
              } else if (e.key === "Escape") {
                // Back to the buttons, not a Deny.
                e.preventDefault();
                setReplying(false);
              }
            }}
          />
          <div className="permission-actions">
            <button className="primary" disabled={!reply.trim()} onClick={sendReply}>
              Send
            </button>
            <button onClick={() => setReplying(false)}>Back</button>
          </div>
        </div>
      ) : (
        <div className="permission-actions">
          <button className="primary" title={docked ? "Allow (⌘⏎)" : undefined} onClick={() => onDecide(item.id, true)}>
            Allow{docked && <kbd aria-hidden="true">⌘⏎</kbd>}
          </button>
          {choices.length > 0 && (
            <button className="permission-always" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
              {alwaysLabel(choices)}
              <Chevron />
            </button>
          )}
          <span className="permission-gap" />
          <button className="permission-quiet permission-plain" onClick={() => setReplying(true)}>
            Reply instead
          </button>
          <button className="permission-quiet" title={beside ? "Deny" : "Deny (Esc)"} onClick={() => onDecide(item.id, false)}>
            Deny{docked && !beside && <kbd aria-hidden="true">esc</kbd>}
          </button>
        </div>
      )}
      {menuOpen && <AlwaysMenu id={item.id} choices={choices} menu={menu} onDecide={onDecide} />}
    </div>
    {copy.node}
    </>
  );
}

/** A card whose main text is longer than this is shown cut, says how much is hidden, and can't be allowed until it is all shown. */
const CLIP_LINES = 12;
const CLIP_CHARS = 1500;

const field = (o: Record<string, unknown>, key: string) => (typeof o[key] === "string" ? (o[key] as string) : "");

/** `s` up to its first line, with how many more there are. */
const firstLine = (s: string) => {
  const lines = s.split("\n");
  return lines.length > 1 ? `${lines[0]} (+${lines.length - 1} more lines)` : lines[0] ?? "";
};

// A request from another agent (Codex, Gemini), as its backend wrote it out: every character that could hide or fake something is
// already an escape, and what it will do is in labelled parts, never one string that could pose as another. Allow stays off
// until all of it has been shown. Always allow… only for an agent whose requests Lantern's saved rules answer (RULE_PROVIDERS), and
// then only for the calls its backend named (`rule_calls`): the command it would run, or the files it would write.
function ProviderCard({ item, onDecide }: { item: PermissionItem; onDecide: Decide }) {
  const [all, setAll] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  useDismiss(menuOpen, menu, () => setMenuOpen(false));
  const o = (item.input && typeof item.input === "object" ? item.input : {}) as Record<string, unknown>;
  const choices = RULE_PROVIDERS.includes(item.provider ?? "") ? ruleChoicesForCalls(o.rule_calls) : [];
  const main = field(o, "command") || field(o, "file_path") || field(o, "permissions");
  const action = field(o, "action");
  const copy = useRequestCopy(item);
  if (item.decision !== null) {
    const allowed = item.decision === "allowed";
    return (
      <>
        <div className={`permission-done ${item.withdrawn ? "withdrawn" : item.decision}`} {...copy.handlers}>
          <span className="decision">{item.withdrawn ? "Not answered" : allowed ? "✓ Allowed" : "✕ Denied"}</span> {item.toolName}
          <span className="permission-done-detail"> · {firstLine(main || action)}</span>
        </div>
        {copy.node}
      </>
    );
  }
  const lines = main.split("\n");
  const clipped = lines.length > CLIP_LINES || main.length > CLIP_CHARS;
  const shown = clipped && !all ? lines.slice(0, CLIP_LINES).join("\n").slice(0, CLIP_CHARS) : main;
  const unreadable = !main && !action;
  const facts: [string, string][] = [["Runs in", field(o, "cwd")], ["Network", field(o, "network")]];
  const warnings = Array.isArray(o.warnings) ? o.warnings.filter((w): w is string => typeof w === "string") : [];
  const reason = field(o, "description");
  return (
    <>
    <div className="permission" {...copy.handlers}>
      <div className="card-head">
        <div className="permission-title">
          Allow <strong>{item.toolName}</strong>?
        </div>
        {copy.button}
      </div>
      {action && <div className="permission-action">{action}</div>}
      {main && <pre className="permission-detail open">{shown}</pre>}
      {clipped && !all && (
        <div className="permission-clipped">
          Shown cut: {lines.length} lines, {main.length} characters in all.{" "}
          <button className="link-button" onClick={() => setAll(true)}>
            Show all
          </button>
        </div>
      )}
      {unreadable && <div className="permission-warning">{providerName(item.provider ?? "")} didn't say what this would do. Deny it.</div>}
      <dl className="permission-facts">
        {facts.filter(([, v]) => v).map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {reason && (
        <div className="permission-reason">
          <span>{providerName(item.provider ?? "")} says, and Lantern doesn't check:</span> {reason}
        </div>
      )}
      {warnings.map((w) => (
        <div key={w} className="permission-warning">
          ⚠ {w}
        </div>
      ))}
      <div className="permission-actions">
        <button className="primary" disabled={unreadable || (clipped && !all)} title={clipped && !all ? "Show all of it first" : undefined} onClick={() => onDecide(item.id, true)}>
          Allow
        </button>
        {choices.length > 0 && (
          <button className="permission-always" disabled={unreadable || (clipped && !all)} aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
            {alwaysLabel(choices)}
            <Chevron />
          </button>
        )}
        <button onClick={() => onDecide(item.id, false)}>Deny</button>
      </div>
      {menuOpen && <AlwaysMenu id={item.id} choices={choices} menu={menu} onDecide={onDecide} />}
    </div>
    {copy.node}
    </>
  );
}

const planOf = (input: unknown) => (input && typeof input === "object" && typeof (input as { plan?: unknown }).plan === "string" ? (input as { plan: string }).plan : "");

// Plan mode's result: the plan, and whether to go ahead with it. Once answered it folds to one line that reopens.
function PlanCard({ item, onDecide }: { item: PermissionItem; onDecide: Decide }) {
  const [open, setOpen] = useState(false);
  const copy = useRequestCopy(item);
  const plan = (
    <div className="plan-body">
      <Md>
        {planOf(item.input) || "_Claude didn't include the plan._"}
      </Md>
    </div>
  );
  if (item.decision !== null) {
    return (
      <>
        <div className="plan-card done" {...copy.handlers}>
          <button className="activity-line" aria-expanded={open} onClick={() => setOpen(!open)}>
            <span className="chev" aria-hidden />
            <span className="activity-text">{item.decision === "allowed" ? "Plan approved" : "Kept planning"}</span>
          </button>
          {open && plan}
        </div>
        {copy.node}
      </>
    );
  }
  return (
    <>
      <div className="permission plan-card" {...copy.handlers}>
        <div className="card-head">
          <div className="permission-title">Plan ready</div>
          {copy.button}
        </div>
        {plan}
        <div className="permission-actions">
          <button className="primary" onClick={() => onDecide(item.id, true)}>
            Approve plan
          </button>
          <button onClick={() => onDecide(item.id, false)}>Keep planning</button>
        </div>
      </div>
      {copy.node}
    </>
  );
}

const stepsOf = (input: unknown) => (input && typeof input === "object" && typeof (input as { steps?: unknown }).steps === "string" ? (input as { steps: string }).steps : "");

// Debug mode: Claude has its logging in place and waits while you trigger the bug. What you type (often the logs you
// saw) goes back to it with your answer.
function ReproduceCard({ item, onDecide }: { item: PermissionItem; onDecide: Decide }) {
  const [note, setNote] = useState("");
  const [open, setOpen] = useState(false);
  const copy = useRequestCopy(item);
  const steps = (
    <div className="plan-body">
      <Md>
        {stepsOf(item.input) || "_Reproduce the bug the way you found it._"}
      </Md>
    </div>
  );
  if (item.decision !== null) {
    return (
      <>
        <div className="plan-card done" {...copy.handlers}>
          <button className="activity-line" aria-expanded={open} onClick={() => setOpen(!open)}>
            <span className="chev" aria-hidden />
            <span className="activity-text">{item.decision === "allowed" ? "You reproduced it" : "Couldn't reproduce"}</span>
          </button>
          {open && (
            <>
              {steps}
              {item.note && <pre className="permission-detail repro-note">{item.note}</pre>}
            </>
          )}
        </div>
        {copy.node}
      </>
    );
  }
  const answer = (reproduced: boolean) => onDecide(item.id, reproduced, note.trim() || undefined);
  return (
    <>
    <div className="permission plan-card" {...copy.handlers}>
      <div className="card-head">
        <div className="permission-title">Reproduce the bug</div>
        {copy.button}
      </div>
      {steps}
      <textarea
        className="repro-input"
        rows={3}
        autoCapitalize="off"
        autoCorrect="off"
        placeholder="What did you see? Paste the [lantern-debug] logs or anything odd (optional)"
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <div className="permission-actions">
        <button className="primary" onClick={() => answer(true)}>
          I've reproduced it
        </button>
        <button onClick={() => answer(false)}>Couldn't reproduce</button>
      </div>
    </div>
    {copy.node}
    </>
  );
}

const textOf = (input: unknown, key: string) => (input && typeof input === "object" && typeof (input as Record<string, unknown>)[key] === "string" ? ((input as Record<string, string>)[key]) : "");

// Claude asks before one action that is hard to undo or reaches outside (merging a pull request, pushing a tag). The
// action and details are Claude's own words, shown exactly as written and only as text: never markdown or HTML. Approving
// covers that action alone; nothing is saved, and Lantern doesn't run it.
function ApprovalCard({ item, onDecide }: { item: PermissionItem; onDecide: Decide }) {
  const [note, setNote] = useState("");
  const action = textOf(item.input, "action").trim() || "(no action named)";
  const details = textOf(item.input, "details");
  const copy = useRequestCopy(item);
  if (item.decision !== null) {
    return (
      <>
        <div className={`permission-done ${item.withdrawn ? "withdrawn" : item.decision}`} {...copy.handlers}>
          <span className="decision">{item.withdrawn ? "Not answered:" : item.decision === "allowed" ? "You approved:" : "You declined:"}</span> <span title={item.note ?? undefined}>{action}</span>
          {item.note && <span className="permission-done-detail"> · {item.note.split("\n")[0]}</span>}
        </div>
        {copy.node}
      </>
    );
  }
  const answer = (approved: boolean) => onDecide(item.id, approved, note.trim() || undefined);
  return (
    <>
    <div className="permission plan-card approval-card" {...copy.handlers}>
      <div className="card-head">
        <div className="permission-title">Approval needed</div>
        {copy.button}
      </div>
      <div className="approval-action">{action}</div>
      {details && <pre className="permission-detail approval-details">{details}</pre>}
      <textarea
        className="repro-input"
        rows={2}
        autoCapitalize="off"
        autoCorrect="off"
        placeholder="Add a note for Claude (optional)"
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <div className="permission-actions">
        <button className="primary" onClick={() => answer(true)}>
          Approve
        </button>
        <button onClick={() => answer(false)}>Decline</button>
      </div>
    </div>
    {copy.node}
    </>
  );
}

export function describeInput(input: unknown): string {
  if (input && typeof input === "object") {
    const o = input as Record<string, unknown>;
    for (const key of ["command", "file_path", "url", "query"]) if (typeof o[key] === "string") return o[key] as string;
  }
  return JSON.stringify(input, null, 2);
}
