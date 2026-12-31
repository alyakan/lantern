import { useEffect, useRef, useState } from "react";
import type { ModelOption } from "../types";
import { choiceName, MODEL_CHOICES, modelLabel, optionNames } from "../lib/models";
import { EFFORT_HINT, EFFORT_LEVELS, effortLabel } from "../lib/effort";
import { CUSTOM_HARNESS, DEFAULT_HARNESS, summary, type Preset } from "../lib/preset";
import { useMenuInside } from "../lib/useMenuInside";
import { accountOptions, lacks, moveNote, type AccountChoice, type ProviderChoice } from "../lib/runsOn";
import { ChoiceSection } from "./ChoiceSection";
import { useMenuKeys } from "./useMenuKeys";

/** claude lists its recommended picks first; everything after these is an older version. */
const PRIMARY = 5;

interface Row {
  /** null = Default (no --model). */
  value: string | null;
  name: string;
  hint: string;
}

/** Bars that fill with the level: none for Default, all five for Max. */
function EffortBars({ level }: { level: string | null }) {
  const filled = level ? EFFORT_LEVELS.indexOf(level as (typeof EFFORT_LEVELS)[number]) + 1 : 0;
  return (
    <svg width="13" height="11" viewBox="0 0 13 11" aria-hidden className="effort-bars">
      {EFFORT_LEVELS.map((_, i) => (
        <rect key={i} x={i * 2.6} y={9 - i * 2} width="1.6" height={2 + i * 2} rx="0.6" fill="currentColor" opacity={i < filled ? 1 : 0.28} />
      ))}
    </svg>
  );
}

interface Props {
  /** The model claude says it is running, from its init message. */
  running: string | null;
  /** The model: what the chat chose (null = Claude Code's default), and how to change it. */
  chosen: string | null;
  onChoose: (model: string | null) => void;
  /** The model claude ran with when nothing was chosen, if seen; names what "Default" means. */
  defaultModel?: string | null;
  /** Model ids claude reported for each alias, so rows can show versions. */
  ids?: Record<string, string>;
  /** The models claude offers (from its initialize reply); until they arrive, a built-in short list. */
  options?: ModelOption[];
  /** Thinking effort: the chosen level (null = default), what the model takes (none hides it) and how to change it. */
  effort?: { chosen: string | null; levels: string[]; onChoose: (level: string | null) => void };
  /** The presets (which models do what) and the chat's: without them the menu is just the model and effort choices. */
  presets?: Preset[];
  preset?: string;
  onPreset?: (id: string) => void;
  /** Opens Settings → Preset, to edit presets or make one. */
  onEdit?: () => void;
  disabled?: boolean;
  /** What the chat's agent is called: whose setting "Default" is. Claude's unless said. */
  agent?: string;
  /** The providers to choose from: a row over the models, only when there is more than one. */
  providers?: ProviderChoice;
  /** The accounts to choose from: a row over the models, only when some have been added. */
  accounts?: AccountChoice;
}

// The one chip under the box for what a chat runs on: its model, and the preset when one is on ("Sonnet 5.5 · Balanced"), with
// the account (or else the provider) quietly after it where there is more than one.
// One menu: the provider and the account, each folded into a row, then the models, then thinking effort, then the presets (a model for each role: the main one, its advisor and
// subagents). A change applies from the next message (effort and presets restart the chat's claude on the same session). On a
// preset, picking a model or effort makes the chat Custom, which the chip and the note at the top of the menu say.
export function ModelsPicker({ running, chosen, onChoose, defaultModel = null, ids = {}, options = [], effort, presets, preset, onPreset, onEdit, disabled, agent = "Claude", providers, accounts }: Props) {
  const [open, setOpen] = useState(false);
  const [showOlder, setShowOlder] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const { ref: menu, style: menuStyle } = useMenuInside(open, [showOlder]);
  const keys = useMenuKeys(open, root);
  const withPresets = !!presets && !!onPreset;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const current = presets?.find((h) => h.id === preset) ?? presets?.[0];
  const resolvedDefault = (chosen === null && running) || options.find((o) => o.value === "default")?.resolved_model || defaultModel;
  // Default is not counted: it is said to be the model it resolves to, which another row names too.
  const own = options.filter((o) => o.value !== "default");
  const optionLabels = optionNames(own);
  const rows: Row[] = options.length
    ? options.map((o) =>
        o.value === "default"
          ? { value: null, name: choiceName(null, resolvedDefault), hint: `${agent === "Claude" ? "Claude Code" : agent}'s setting` }
          : { value: o.value, name: optionLabels[own.indexOf(o)], hint: o.description },
      )
    : MODEL_CHOICES.map((c) => ({ value: c.value, name: choiceName(c.value, resolvedDefault, ids), hint: c.hint }));

  // Until the next turn's init confirms a switch, show what was chosen rather than the model still running.
  const confirmed = running && chosen !== null && running.includes(chosen);
  const model = confirmed ? modelLabel(running) : (rows.find((r) => r.value === chosen)?.name ?? choiceName(chosen, resolvedDefault, ids));
  // "Default (Opus 5.5)" is just "Opus 5.5" on a chip; the menu keeps saying what Default means.
  const chipModel = /^Default \((.*)\)$/.exec(model)?.[1] ?? model;

  // Older versions stay folded away, unless the one in use is among them.
  const older = rows.slice(PRIMARY);
  const olderOpen = showOlder || older.some((r) => r.value === chosen);

  const modelRow = (r: Row) => (
    <button
      key={r.value ?? "default"}
      role="menuitemradio"
      aria-checked={r.value === chosen}
      className={`menu-row${r.value === chosen ? " current" : ""}`}
      onClick={() => {
        setOpen(false);
        if (r.value !== chosen) onChoose(r.value);
      }}
    >
      <span className="menu-row-title">{r.name}</span>
      <span className="menu-row-meta">{r.hint}</span>
    </button>
  );
  const effortRows: (string | null)[] = effort ? [null, ...EFFORT_LEVELS.filter((l) => effort.levels.includes(l))] : [];

  const custom = current?.id === CUSTOM_HARNESS;
  // A preset is on (not Standard, which is just the model and effort): the chip names it after the model it runs.
  const onPresetOn = !!current && current.id !== DEFAULT_HARNESS;
  const presetName = current && (custom && current.from ? `Custom (${current.from}, changed)` : current.name);
  const label = onPresetOn ? `${chipModel} · ${current.name}` : chipModel;
  const provider = providers && providers.options.length > 1 ? (providers.options.find((o) => o.id === providers.chosen) ?? providers.options[0]) : undefined;
  const logins = accounts && accounts.list.length > 0 ? accountOptions(accounts.list) : undefined;
  const login = logins && (logins.find((o) => o.id === accounts?.chosen) ?? logins[0]);
  // The account says more than the provider: only Claude has them, and the model names Claude already.
  const hint = login?.name ?? provider?.name;
  const runsOn = `${provider ? ` · Runs on ${provider.name}` : ""}${login ? ` · Signed in as ${login.name}` : ""}`;
  // A pick closes the menu; the one already chosen changes nothing.
  const pick = (now: string | undefined, onChoose: (id: string) => void) => (id: string) => {
    setOpen(false);
    if (id !== now) onChoose(id);
  };
  const title = `Model: ${model}${effort ? ` · Effort ${effortLabel(effort.chosen)}` : ""}${onPresetOn ? ` · Preset: ${presetName} · ${summary(current)}` : ""}${runsOn}`;

  return (
    <div className="model-picker" ref={root} onClick={(e) => e.stopPropagation()}>
      <button className={`composer-item model-button${onPresetOn ? " preset-on" : ""}`} aria-haspopup="menu" aria-expanded={open} disabled={disabled} title={title} aria-label={hint ? `${label}${runsOn}` : undefined} onClick={() => setOpen(!open)}>
        <span className="model-name">{label}</span>
        {hint && <span className="model-hint">{hint}</span>}
        <span className="chev down" aria-hidden />
      </button>
      {open && (
        <div className="menu model-menu customize-menu" ref={menu} style={menuStyle} role="menu" aria-label="Model" onKeyDown={keys.onKeyDown}>
          {provider && providers && <ChoiceSection name="Provider" options={providers.options.map((o) => ({ id: o.id, name: o.name, hint: lacks(o.capabilities) }))} chosen={provider.id} onPick={pick(provider.id, providers.onChoose)} />}
          {logins && login && accounts && <ChoiceSection name="Account" options={logins} chosen={login.id} onPick={pick(login.id, accounts.onChoose)} note={moveNote(accounts)} off={accounts.moving ? "Its threads are still moving" : undefined} />}
          {(provider || login) && <div className="menu-sep" role="separator" />}
          {onPresetOn && current && (
            <div className="menu-note">
              {custom ? `${presetName}: ` : `${current.name} is on: `}a model or effort you pick here {custom ? "applies" : "makes this chat Custom, and applies"} to this chat only.
            </div>
          )}
          <div className="menu-heading">Model</div>
          {rows.slice(0, PRIMARY).map(modelRow)}
          {older.length > 0 && (
            <>
              <button role="menuitem" className="menu-heading menu-toggle" aria-expanded={olderOpen} onClick={() => setShowOlder(!olderOpen)}>
                <span className="chev" aria-hidden />
                Older models
              </button>
              {olderOpen && older.map(modelRow)}
            </>
          )}
          {effort && effortRows.length > 1 && (
            <>
              <div className="menu-heading">Thinking effort</div>
              {effortRows.map((level) => (
                <button
                  key={level ?? "default"}
                  role="menuitemradio"
                  aria-checked={level === effort.chosen}
                  className={`menu-row effort-row${level === effort.chosen ? " current" : ""}`}
                  onClick={() => {
                    setOpen(false);
                    if (level !== effort.chosen) effort.onChoose(level);
                  }}
                >
                  <EffortBars level={level} />
                  <span className="menu-row-title">{effortLabel(level)}</span>
                  <span className="menu-row-meta">{level ? EFFORT_HINT[level] : "Claude Code's setting"}</span>
                </button>
              ))}
            </>
          )}
          {withPresets && (
            <>
              <div className="menu-heading preset-heading">Presets: a model for each role</div>
              {presets.map((h) => (
                <button
                  key={h.id}
                  role="menuitemradio"
                  aria-checked={h.id === current?.id}
                  className={`menu-row preset-choice${h.id === current?.id ? " current" : ""}`}
                  onClick={() => {
                    setOpen(false);
                    if (h.id !== current?.id) onPreset(h.id);
                  }}
                >
                  <span className="menu-row-title">{h.name}</span>
                  <span className="menu-row-meta">{h.id === DEFAULT_HARNESS ? "No preset: the model and effort above" : h.id === CUSTOM_HARNESS && h.from ? `${h.from}, changed · ${summary(h)}` : summary(h)}</span>
                </button>
              ))}
              {onEdit && (
                <button
                  role="menuitem"
                  className="menu-row preset-edit"
                  onClick={() => {
                    setOpen(false);
                    onEdit();
                  }}
                >
                  <span className="menu-row-title">Edit presets…</span>
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
