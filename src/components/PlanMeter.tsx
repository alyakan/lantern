import { useEffect, useState } from "react";
import type { ProviderUsage } from "../../shared/protocol/generated/ProviderUsage";
import { accountKeys, accountLabel, CLAUDE_KEY, claudeKey, currentWindow, isClaudeKey, limitName, PLAN_STOP, planLevel, useProviderUsage } from "../lib/planUsage";
import { weekForecast, whenText } from "../lib/weekUsage";
import { CLAUDE, providerName } from "../lib/provider";
import { evenPace } from "../lib/usageMarks";
import { usageLine } from "../lib/cost";
import { modelLine, promptLine, type ModelShare, type UsageRow, type UsageState } from "../lib/usage";
import { usePopover } from "../lib/usePopover";
import { ChevronIcon } from "./icons";

interface Props {
  /** What the menu lists (computed when it opens), and opening one of the chats. Left out: the ring is only a reading. */
  usage?: { rows: () => UsageRow[]; onOpen: (slot: string) => void; switchToCodex?: () => void; account?: string; provider?: string };
}

const STATE_LABEL: Record<UsageState, string> = { working: "Working", waiting: "Needs you", idle: "Idle", ended: "Stopped" };

/**
 * The plan's limits: one ring in the title bar for the account the open chat runs on, as full as its limit that is closest
 * to full. It is only a ring while there is plenty left; the number joins it from 80% and the colour from 95%. The menu has
 * every provider and account, and under them what the open chats have used.
 */
export function PlanMeter({ usage }: Props) {
  const providers = useProviderUsage();
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(Date.now);
  const { box, button, list, id } = usePopover(open, () => setOpen(false), false);
  // Focus goes to the menu, not its first button: that one can be far down, and the menu would open scrolled to it.
  useEffect(() => {
    if (open) list.current?.focus();
  }, [open]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  // Each Claude account has limits of its own; an endpoint has none, and says so in the menu.
  const provider = usage?.provider ?? CLAUDE;
  const active = provider === CLAUDE ? claudeKey(usage?.account) : provider;
  // A reading kept for an account that has since been removed is not listed.
  const accounts = accountKeys();
  const keys = [...new Set([active, CLAUDE_KEY, ...accounts, "codex", ...Object.keys(providers).filter((k) => !isClaudeKey(k) || k === CLAUDE_KEY || accounts.includes(k))])];
  const plans = keys.map((key) => ({ key, name: accountLabel(key) ?? providerName(key), reading: providers[key], windows: providers[key]?.windows.filter((w) => currentWindow(w, now)) ?? [] }));
  const mine = plans[0];
  const used = mine.windows.length ? Math.max(...mine.windows.map((w) => w.used)) : null;
  const level = usageLevel(used);
  const said = used === null ? `${mine.name}: no current reading` : `${mine.name}: ${mine.windows.map((w) => `${limitName(w).replace("This", "this")} ${pct(w.used)}% used`).join(", ")}`;
  return (
    <div className="plan-meter-box" ref={box}>
      <button
        ref={button}
        className={`icon plan-meter ${level}${open ? " pressed" : ""}`}
        title={`Plan usage. ${said}`}
        aria-label={`Plan usage. ${said}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <svg className="plan-ring" width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden>
          <circle className="plan-ring-track" cx="8" cy="8" r="6.2" />
          {used !== null && used > 0 && <circle className="plan-ring-fill" cx="8" cy="8" r="6.2" pathLength={100} strokeDasharray={`${Math.max(3, pct(used))} 100`} transform="rotate(-90 8 8)" />}
        </svg>
        {used !== null && level !== "ok" && <span className="plan-meter-pct">{pct(used)}%</span>}
      </button>
      {open && (
        <div id={id} ref={list} className="menu usage-pop" role="dialog" aria-label="Plan usage" tabIndex={-1}>
          {plans.map(({ key, name, reading, windows }) => (
            <section key={key} className="usage-plan" aria-label={`${name} usage`}>
              <p className="usage-plan-name">
                <span>{name}</span>
                {key === active && <span className="usage-plan-this">This chat</span>}
                {reading && windows.length > 0 && <span className="usage-plan-at">Updated {clock(new Date(reading.updated_at * 1000))}</span>}
              </p>
              {windows.length === 0 ? (
                <p className="usage-empty">No current reading</p>
              ) : (
                windows.map((w) => <LimitLine key={w.label} name={limitName(w)} window={w} now={now} />)
              )}
              {key === active && windows.some((w) => w.used >= PLAN_STOP) && usage?.switchToCodex && (
                <button className="soft" onClick={() => { setOpen(false); usage.switchToCodex!(); }}>Switch this chat to Codex</button>
              )}
            </section>
          ))}
          {usage && (
            <>
              <div className="menu-sep" />
              <div className="menu-heading">Used by open chats and teams</div>
              <UsageList rows={usage.rows()} onOpen={(slot) => { setOpen(false); usage.onOpen(slot); }} />
              <p className="usage-note">Totals since each chat started, across providers. These do not add up to a subscription percentage.</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

const usageLevel = (used: number | null): "ok" | "warn" | "stop" => (used === null ? "ok" : planLevel({ used, resetsAt: null }));

const pct = (used: number) => Math.round(Math.min(1, Math.max(0, used)) * 100);

const clock = (d: Date) => d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** "Resets today 14:30", and for a week where the pace so far leads. */
function resetText(w: ProviderUsage["windows"][number], now: number): string {
  if (w.used >= 1) return w.resets_at === null ? "Limit reached" : `Limit reached. Resets ${whenText(w.resets_at, now)}`;
  if (w.resets_at === null) return "";
  const resets = `Resets ${whenText(w.resets_at, now)}`;
  const f = w.minutes === 10080 ? weekForecast({ used: w.used, resetsAt: w.resets_at }, now) : null;
  if (!f) return resets;
  return f.runsOutAt !== null ? `At this pace it runs out ${whenText(f.runsOutAt, now)}. ${resets}` : `${resets}, about ${Math.round(f.byReset * 100)}% used by then at this pace`;
}

/** One limit on its line: its name, how much is used, a thin bar with a tick where an even pace would be by now, and when it resets. */
function LimitLine({ name, window: w, now }: { name: string; window: ProviderUsage["windows"][number]; now: number }) {
  const pace = w.minutes ? evenPace(w.resets_at, w.minutes * 60, now) : null;
  const resets = resetText(w, now);
  return (
    <section className={`usage-bar ${usageLevel(w.used)}`} aria-label={name}>
      <div className="usage-bar-head">
        <span>{name}</span>
        <span className="usage-bar-pct">{pct(w.used)}%</span>
      </div>
      <div className="usage-bar-track" role="meter" aria-label={`${name} used`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct(w.used)}>
        <span className="usage-bar-fill" style={{ width: `${pct(w.used)}%` }} />
        {pace !== null && <span className="usage-bar-pace" style={{ left: `${pace * 100}%` }} title={`An even pace would be at ${pct(pace)}% now`} />}
      </div>
      {resets && <p className="usage-bar-sentence">{resets}</p>}
    </section>
  );
}

function UsageList({ rows, onOpen }: { rows: UsageRow[]; onOpen: (slot: string) => void }) {
  const [shown, setShown] = useState<Set<string>>(new Set());
  const toggle = (slot: string) =>
    setShown((s) => {
      const next = new Set(s);
      if (!next.delete(slot)) next.add(slot);
      return next;
    });
  if (rows.length === 0) return <p className="usage-empty">Nothing open has used any of it yet.</p>;
  return (
    <ul className="usage-list" aria-label="Chats and teams, biggest first">
      {rows.map((r) => (
        <li key={r.slot}>
          <Row row={r} onOpen={onOpen} expanded={r.members ? shown.has(r.slot) : undefined} onToggle={() => toggle(r.slot)} />
          {r.members && shown.has(r.slot) && (
            <ul className="usage-members" aria-label={`${r.name}'s agents`}>
              {r.members.map((m) => (
                <li key={m.slot}>
                  <Row row={m} onOpen={onOpen} member />
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}

function Row({ row, onOpen, expanded, onToggle, member }: { row: UsageRow; onOpen: (slot: string) => void; expanded?: boolean; onToggle?: () => void; member?: boolean }) {
  const spent = usageLine(row.cost > 0 ? row.cost : null, row.tokens > 0 ? row.tokens : null);
  const agents = row.members ? row.members.length - 1 : 0;
  const where = [!member && !row.members ? row.project : null, row.members ? (agents === 0 ? "Lead only" : `Lead and ${agents} ${agents === 1 ? "agent" : "agents"}`) : null].filter(Boolean).join(" · ");
  const prompt = promptLine(row);
  return (
    <div className={`usage-row${member ? " member" : ""}`}>
      {expanded === undefined ? (
        <span className="usage-gap" aria-hidden />
      ) : (
        <button className="icon usage-toggle" aria-expanded={expanded} aria-label={`${expanded ? "Hide" : "Show"} ${row.name}'s agents`} title={expanded ? "Hide its agents" : "Show its agents"} onClick={onToggle}>
          <ChevronIcon up={expanded} />
        </button>
      )}
      <span className={`node-dot ${row.state}`} aria-hidden />
      <span className="usage-text">
        <button className="usage-name" title={`Open ${row.name}`} onClick={() => onOpen(row.slot)}>
          {row.name}
        </button>
        <span className="usage-sub">
          {where && `${where}${row.models.length > 0 ? " · " : ""}`}
          <Models models={row.models} />
        </span>
        {prompt && (
          <span className="usage-sub usage-prompt" title="What each message starts from (the prompt, tools, skills and plugins), and how much of what the chat sends is read from the cache, which costs a tenth of fresh input. The share leaves out each session's first turn, where most of the cache is written, so it reads a little high">
            {prompt}
          </span>
        )}
      </span>
      <span className="usage-figures">
        <span className="usage-state">{STATE_LABEL[row.state]}</span>
        <span className="usage-spent">{spent ?? "none yet"}</span>
      </span>
    </div>
  );
}

/** "Sonnet 62%, Opus 38%", with Opus (the dear one) in amber. */
function Models({ models }: { models: ModelShare[] }) {
  if (models.length === 0) return null;
  return (
    <span className="usage-models" title={modelLine(models)}>
      {models.map((m, i) => (
        <span key={m.name} className={m.name === "Opus" ? "opus" : undefined}>
          {i > 0 && ", "}
          {modelLine([m])}
        </span>
      ))}
    </span>
  );
}
