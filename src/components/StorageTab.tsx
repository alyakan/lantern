import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { api } from "../api";
import { diskBar, diskFigures, GROUPS, groupOf, idleText, isTicked, kindColour, outcomeText, rangeOf, selection, sizeText, summaryText, type DiskFigures } from "../lib/storage";
import { relativeTime } from "../lib/time";
import type { StorageItem, StorageKind, StorageView } from "../types";
import { ConfirmDialog } from "./ConfirmDialog";
import { TabEmpty } from "./TabEmpty";

/** The Storage panel's data: loaded when the app opens and again whenever the backend says the scan moved on. */
export function useStorageView(): StorageView | null {
  const [view, setView] = useState<StorageView | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => api.storageState().then((v) => live && setView(v), () => {});
    load();
    // Outside the app (tests, a browser) there are no events to listen to.
    const unlisten = api.onStorageChanged(load).catch(() => null);
    return () => {
      live = false;
      unlisten.then((f) => f?.());
    };
  }, []);
  return view;
}

/** What Claude marked: how many suggestions the scan has, for the title bar button's badge. */
export const suggestedCount = (view: StorageView | null) => view?.items.filter((i) => i.suggestion !== null).length ?? 0;

/** The message that sends Claude to scan and suggest. */
export const FREE_UP_SPACE_REQUEST = "Free up disk space: scan this Mac with the storage tools, then mark what is safe to delete (storage_suggest) with a short reason each. I'll review it in the Storage panel (the disk button in the title bar) and delete from there.";

const SHOWN = 40;
/** How often the disk's free space is read while the tab is open, as the menu bar panel does: a scan or a delete is not
 * the only thing that changes it. */
const DISK_MS = 3000;

/** The disk's free space and size, read now and every DISK_MS while the tab is open; null until the first read. */
function useLiveDisk(): { free: number | null; total: number | null } | null {
  const [disk, setDisk] = useState<{ free: number | null; total: number | null } | null>(null);
  useEffect(() => {
    let live = true;
    const read = () => api.menubarStats().then((s) => live && setDisk({ free: s.disk_free, total: s.disk_total }), () => {});
    read();
    const timer = window.setInterval(read, DISK_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, []);
  return disk;
}

/** Safe, and nothing about it gives pause (not changed today, not a cache in use): what "Tick all safe" ticks. */
const plainSafe = (i: StorageItem) => i.risk === "safe" && i.warning === null;

interface Props {
  view: StorageView | null;
  /** Asks Claude, in this chat, to scan and suggest; null when there's no chat to ask. */
  onAsk: (() => void) | null;
  /** Claude is in the middle of a turn in this chat: a request sent meanwhile waits until it ends. */
  busy?: boolean;
}

export function StorageTab({ view, onAsk, busy = false }: Props) {
  // What the user ticked or unticked, by item id: it beats what the scan or Claude ticked, and outlives a rescan.
  const [touched, setTouched] = useState<Map<string, boolean>>(new Map());
  const [open, setOpen] = useState<Set<StorageKind>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [result, setResult] = useState<ReturnType<typeof outcomeText> | null>(null);
  // The row clicked last: a shift-click selects from it to the row clicked.
  const anchor = useRef<string | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const items = useMemo(() => view?.items ?? [], [view]);
  const sel = useMemo(() => selection(items, touched), [items, touched]);
  const total = useMemo(() => GROUPS.reduce((n, g) => n + groupOf(items, g.kind).bytes, 0), [items]);
  const live = useLiveDisk();
  const disk = useMemo(() => (view ? diskFigures({ total_bytes: live?.total ?? view.total_bytes, free_bytes: live?.free ?? view.free_bytes, purgeable_bytes: view.purgeable_bytes }, sel) : null), [view, sel, live]);
  const working = deleting || !!view?.deleting;
  // What the confirmation names: ticked items that need a judgement (review risk) or that only Claude's suggestion ticked.
  const look = useMemo(() => {
    const ticked = new Set(sel.ids);
    return items.filter((i) => ticked.has(i.id) && (i.risk === "review" || (i.suggestion !== null && !i.ticked)));
  }, [items, sel]);

  if (!view) return <TabEmpty title="Storage">Looking at the disk…</TabEmpty>;
  const goTo = (kind: StorageKind) => body.current?.querySelector(`section.storage-group[data-kind="${kind}"]`)?.scrollIntoView?.({ behavior: "smooth", block: "start" });

  const set = (ids: string[], on: boolean) => setTouched((t) => new Map([...t, ...ids.map((id) => [id, on] as const)]));
  // The rows in the order drawn, for a shift-click's range; a blocked row in the range stays as it is.
  const drawn = GROUPS.flatMap(({ kind }) => {
    const g = groupOf(items, kind).items;
    return open.has(kind) ? g : g.slice(0, SHOWN);
  });
  const blockedIds = new Set(items.filter((i) => i.risk === "blocked").map((i) => i.id));
  const toggle = (item: StorageItem, range: boolean) => {
    const on = !isTicked(item, touched);
    const ids = range ? rangeOf(drawn.map((i) => i.id), anchor.current, item.id) : [item.id];
    set(ids.filter((id) => !blockedIds.has(id)), on);
    anchor.current = item.id;
  };
  const scan = () => {
    setResult(null);
    api.storageScan().catch(() => {});
  };
  const doDelete = () => {
    setDeleting(true);
    api
      .storageDelete(sel.ids)
      .then((out) => setResult(outcomeText(out, items)))
      .catch((e) => setResult({ text: String(e), failures: [] }))
      .finally(() => {
        setDeleting(false);
        setConfirming(false);
      });
  };
  const suggested = suggestedCount(view);
  const onlyClaudes = () => setTouched(new Map(items.map((i) => [i.id, i.suggestion !== null] as const)));

  if (view.scanned_at === null && !view.scanning) {
    return (
      <TabEmpty title="Storage">
        <p>
          {view.free_bytes !== null ? `${sizeText(view.free_bytes)} free. ` : ""}
          Scan this Mac for what can be cleared to get space back: git worktrees, stale projects, build output, caches, simulators, what is left in /tmp and the Trash. Nothing is deleted until you tick it and press Delete.
        </p>
        <p>
          <button className="primary" onClick={scan}>
            Scan this Mac
          </button>{" "}
          {onAsk && (
            <button onClick={onAsk} disabled={busy} title={busy ? "Claude is working: this is sent when it's done" : undefined}>
              Ask Claude to scan and suggest
            </button>
          )}
        </p>
      </TabEmpty>
    );
  }

  return (
    <>
      <div className="review-bar storage-bar">
        <span className="storage-status" role="status">
          {view.scanning ? view.progress || "Scanning…" : view.scanned_at !== null ? `Scanned ${relativeTime(view.scanned_at)}` : ""}
        </span>
        <div className="spacer" />
        {onAsk && (
          <button className="ghost" onClick={onAsk} disabled={busy || view.scanning} title="Claude scans, then ticks what it thinks is safe and says why">
            Ask Claude
          </button>
        )}
        <button className="ghost" disabled={working || !items.some(plainSafe)} onClick={() => set(items.filter(plainSafe).map((i) => i.id), true)} title="Select every safe item nothing warns about, in every group">
          Select all safe
        </button>
        {suggested > 0 && (
          <button className="ghost" onClick={onlyClaudes} title="Select only what Claude suggested">
            Claude's picks ({suggested})
          </button>
        )}
        {view.scanning ? (
          <button className="ghost" onClick={() => api.storageCancel()}>
            Stop
          </button>
        ) : (
          <button className="ghost" onClick={scan} disabled={working}>
            Rescan
          </button>
        )}
      </div>
      {/* One scroll for everything between the bars at the top and bottom, so the list keeps its room at the panel's usual size. */}
      <div className="storage-body" ref={body}>
        {disk ? <DiskSummary f={disk} found={total} purgeableKnown={view.purgeable_bytes !== null} /> : <div className="storage-notes">Free space unknown.</div>}
        {(view.snapshots > 0 || view.notes.length > 0) && (
          <div className="storage-notes">
            {view.snapshots > 0 && <p>{view.snapshots === 1 ? "A local Time Machine snapshot exists" : `${view.snapshots} local Time Machine snapshots exist`}: macOS keeps what they hold until it needs the room, so free space can lag behind what you delete.</p>}
            {view.notes.map((n) => (
              <p key={n}>{n}</p>
            ))}
          </div>
        )}
        {result && (
          <div className="storage-result" role="status">
            <p>{result.text}</p>
            {result.failures.map((f) => (
              <p key={f.name} className="storage-failure">
                {f.name}: {f.error}
              </p>
            ))}
          </div>
        )}
        {items.length > 0 && <Jump items={items} onPick={goTo} />}
        {items.length === 0 && !view.scanning && <div className="tests-note storage-empty">Nothing to clear was found.</div>}
        {GROUPS.map(({ kind, title, hint }) => {
          const g = groupOf(items, kind);
          if (g.items.length === 0) return null;
          const all = open.has(kind);
          const rows = all ? g.items : g.items.slice(0, SHOWN);
          const safe = g.items.filter((i) => i.risk === "safe").map((i) => i.id);
          const anyTicked = g.items.some((i) => isTicked(i, touched));
          return (
            <section key={kind} className="storage-group" aria-label={title} data-kind={kind} style={{ "--kind": kindColour(kind) } as CSSProperties}>
              <header className="storage-group-head">
                <span className="storage-swatch" aria-hidden />
                <span className="storage-group-title" title={hint}>
                  {title}
                </span>
                <span className="storage-group-size">{sizeText(g.bytes)}</span>
                <div className="spacer" />
                {anyTicked ? (
                  <button className="ghost" disabled={working} onClick={() => set(g.items.map((i) => i.id), false)} title={`Select nothing in ${title}`}>
                    Clear
                  </button>
                ) : (
                  safe.length > 0 && (
                    <button className="ghost" disabled={working} onClick={() => set(safe, true)} title={`Select every safe item in ${title}`}>
                      Select safe
                    </button>
                  )
                )}
              </header>
              <ul className="storage-list" aria-label={`${title}: shift-click to select a range`}>
                {rows.map((item) => (
                  <Row key={item.id} item={item} ticked={isTicked(item, touched)} disabled={working} onToggle={(range) => toggle(item, range)} />
                ))}
              </ul>
              {g.items.length > SHOWN && (
                <button className="ghost storage-more" onClick={() => setOpen((o) => new Set(all ? [...o].filter((k) => k !== kind) : [...o, kind]))}>
                  {all ? "Show fewer" : `Show all ${g.items.length}`}
                </button>
              )}
            </section>
          );
        })}
      </div>
      <div className="storage-actions">
        <span className="storage-selected" aria-live="polite">
          {summaryText(sel)}
          {sel.ids.length < 2 && <span className="storage-tip"> · Shift-click selects a range</span>}
        </span>
        <div className="spacer" />
        <button className="danger" disabled={sel.ids.length === 0 || working || view.scanning} onClick={() => setConfirming(true)}>
          {working ? "Deleting…" : sel.ids.length > 0 ? `Delete ${sizeText(sel.bytes)}…` : "Delete…"}
        </button>
      </div>
      {confirming && (
        <ConfirmDialog title={`Delete ${sel.ids.length} item${sel.ids.length === 1 ? "" : "s"}?`} confirmLabel="Delete" busyLabel="Deleting…" busy={deleting} onConfirm={doDelete} onCancel={() => setConfirming(false)}>
          <p>
            {sel.permanent > 0 && `${sel.permanent} will be deleted for good. `}
            {sel.toTrash > 0 && `${sel.toTrash} (${sizeText(sel.toTrashBytes)}) will be moved to the Trash, which frees nothing until you delete the Trash items too. `}
            Each one is checked again just before it goes: anything with unsaved work in it is left alone and listed here.
          </p>
          {look.length > 0 && (
            <>
              <p>Look at these first: you ticked them yourself or Claude suggested them, and they aren't plain regenerable files.</p>
              <ul className="storage-confirm-list">
                {look.slice(0, 8).map((i) => (
                  <li key={i.id}>
                    <strong>{i.name}</strong> ({sizeText(i.bytes)}): {i.suggestion ? `Claude: ${i.suggestion}` : i.warning}
                  </li>
                ))}
                {look.length > 8 && <li>and {look.length - 8} more</li>}
              </ul>
            </>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}

/** The disk in one line and one bar: what is free now, what deleting the selection frees and what is free after; the bar shows what
 * stays, what is selected, what macOS can purge and what is free. What goes to the Trash frees nothing yet, so it isn't counted. */
function DiskSummary({ f, found, purgeableKnown }: { f: DiskFigures; found: number; purgeableKnown: boolean }) {
  const bar = diskBar(f);
  const upTo = f.upTo && f.frees > 0 ? "up to " : "";
  const pieces: { tone: string; width: number; label: string }[] = [
    { tone: "stays", width: bar.stays, label: `Used and staying: ${sizeText((bar.stays / 100) * f.total)}` },
    { tone: "selected", width: bar.selected, label: `Freed by deleting what is selected: ${upTo}${sizeText(f.frees)}` },
    { tone: "purgeable", width: bar.purgeable, label: `Purgeable: ${sizeText(f.purgeable)}` },
    { tone: "free", width: bar.free, label: `Free: ${sizeText(f.free)}` },
  ];
  return (
    <section className="storage-hero" aria-label="Disk">
      <div className="storage-hero-head">
        <span className="storage-hero-used">
          <strong>{sizeText(f.free)}</strong> free of {sizeText(f.total)}
          {f.frees > 0 && (
            <>
              {" "}
              → <strong className="storage-hero-after">{`${upTo}${sizeText(f.freeAfter)}`}</strong> after deleting
            </>
          )}
        </span>
        <span className="storage-hero-found">{sizeText(found)} found to clear</span>
      </div>
      <div className="storage-meter" role="img" aria-label={pieces.map((p) => p.label).join(". ")}>
        {pieces.map((p) => p.width > 0 && <span key={p.tone} className={`storage-meter-${p.tone}`} style={{ width: `${p.width}%` }} title={p.label} />)}
      </div>
      {purgeableKnown && f.purgeable > 0 && <p className="storage-hero-note">{sizeText(f.purgeable)} more is purgeable: macOS frees it by itself when it needs the room.</p>}
    </section>
  );
}

/** The groups the scan found, biggest first, each a button that goes to its list. */
function Jump({ items, onPick }: { items: StorageItem[]; onPick: (kind: StorageKind) => void }) {
  const groups = GROUPS.map((g) => ({ ...g, bytes: groupOf(items, g.kind).bytes, count: groupOf(items, g.kind).items.length }))
    .filter((g) => g.count > 0)
    .sort((a, b) => b.bytes - a.bytes);
  return (
    <ul className="storage-jump" aria-label="Storage kinds">
      {groups.map((g) => (
        <li key={g.kind}>
          <button className="storage-jump-item" style={{ "--kind": kindColour(g.kind) } as CSSProperties} title={`Go to ${g.title}`} onClick={() => onPick(g.kind)}>
            <span className="storage-swatch" aria-hidden />
            <span className="storage-legend-name">{g.title}</span>
            <span className="storage-legend-size">{sizeText(g.bytes)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** One line per item: tick, name, size, and under it what it is in a few words. A warning or Claude's reason gets its own line. The whole
 * row ticks, and a shift-click ticks (or unticks) every row from the one clicked last. */
function Row({ item, ticked, disabled, onToggle }: { item: StorageItem; ticked: boolean; disabled: boolean; onToggle: (range: boolean) => void }) {
  const blocked = item.risk === "blocked";
  const idle = idleText(item.idle_days);
  const about = [item.note, idle, item.removal === "trash" ? "goes to the Trash" : null, item.within ? "inside another item" : null].filter(Boolean).join(" · ");
  return (
    <li
      className={`storage-row risk-${item.risk}${ticked ? " ticked" : ""}${blocked || disabled ? "" : " pickable"}`}
      // A shift-click would also select the text between: it selects rows only.
      onMouseDown={(e) => e.shiftKey && e.preventDefault()}
      onClick={(e) => !blocked && !disabled && onToggle(e.shiftKey)}
    >
      <span className="storage-check">
        <input type="checkbox" checked={ticked} disabled={blocked || disabled} aria-label={`Delete ${item.name}`} readOnly />
      </span>
      <div className="storage-main">
        <div className="storage-line">
          <span className="storage-name" title={item.path}>
            {item.name}
          </span>
          <span className="storage-size">{sizeText(item.bytes)}</span>
        </div>
        {about && <div className="storage-meta">{about}</div>}
        {item.warning && <div className={`storage-warn risk-${item.risk}`}>{blocked ? `Can't be deleted: ${item.warning}` : item.warning}</div>}
        {item.suggestion && <div className="storage-claude">Claude: {item.suggestion}</div>}
      </div>
    </li>
  );
}
