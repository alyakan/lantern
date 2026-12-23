import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { api } from "../api";
import { diskFigures, GROUPS, groupOf, groupSelected, idleText, isTicked, kindColour, outcomeText, rangeOf, rowWidth, segments, selection, sizeText, summaryText, tickState, type DiskFigures, type Group, type Segment } from "../lib/storage";
import { relativeTime } from "../lib/time";
import type { StorageItem, StorageKind, StorageView } from "../types";
import { ConfirmDialog } from "./ConfirmDialog";
import { ChevronIcon } from "./icons";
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
  /** This chat was asked already and is still working: asking again would only say it twice. */
  asked?: boolean;
}

export function StorageTab({ view, onAsk, asked = false }: Props) {
  // What the user ticked or unticked, by item id: it beats what the scan or Claude ticked, and outlives a rescan.
  const [touched, setTouched] = useState<Map<string, boolean>>(new Map());
  // Groups showing all their rows (past SHOWN), groups folded shut, and groups whose blocked rows are unfolded.
  const [open, setOpen] = useState<Set<StorageKind>>(new Set());
  const [folded, setFolded] = useState<Set<StorageKind>>(new Set());
  const [showBlocked, setShowBlocked] = useState<Set<StorageKind>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [result, setResult] = useState<ReturnType<typeof outcomeText> | null>(null);
  // The kind the pointer is on in the bar or the legend (the readout names it), and the one whose list is at the top of the scroll.
  const [hot, setHot] = useState<StorageKind | null>(null);
  const [current, setCurrent] = useState<StorageKind | null>(null);
  // The row clicked last: a shift-click selects from it to the row clicked.
  const anchor = useRef<string | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const items = useMemo(() => view?.items ?? [], [view]);
  const sel = useMemo(() => selection(items, touched), [items, touched]);
  const parts = useMemo(() => segments(items, touched), [items, touched]);
  const biggest = useMemo(() => Math.max(0, ...items.map((i) => i.bytes)), [items]);
  // The groups with anything in them, biggest first (what can be cleared), so the bar, its legend and the lists read in one order.
  const groups = useMemo(
    () =>
      GROUPS.map((g) => ({ ...g, group: groupOf(items, g.kind) }))
        .filter((g) => g.group.items.length > 0)
        .sort((a, b) => b.group.bytes - a.group.bytes || b.group.blockedBytes - a.group.blockedBytes),
    [items],
  );
  const total = useMemo(() => groups.reduce((n, g) => n + g.group.bytes, 0), [groups]);
  const live = useLiveDisk();
  const disk = useMemo(() => (view ? diskFigures({ total_bytes: live?.total ?? view.total_bytes, free_bytes: live?.free ?? view.free_bytes, purgeable_bytes: view.purgeable_bytes }, sel) : null), [view, sel, live]);
  const working = deleting || !!view?.deleting;
  // What the confirmation names: ticked items that need a judgement (review risk) or that only Claude's suggestion ticked.
  const look = useMemo(() => {
    const ticked = new Set(sel.ids);
    return items.filter((i) => ticked.has(i.id) && (i.risk === "review" || (i.suggestion !== null && !i.ticked)));
  }, [items, sel]);

  // The sticky summary's height, so each group's header sticks just under it and a jump lands its group below it.
  useLayoutEffect(() => {
    const el = top.current;
    const scroller = body.current;
    if (!el || !scroller || typeof ResizeObserver === "undefined") return;
    const fit = () => scroller.style.setProperty("--storage-top", `${el.offsetHeight}px`);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  });

  if (!view) return <TabEmpty title="Storage">Looking at the disk…</TabEmpty>;
  const goTo = (kind: StorageKind) => {
    setFolded((f) => new Set([...f].filter((k) => k !== kind)));
    setCurrent(kind);
    body.current?.querySelector(`section.storage-group[data-kind="${kind}"]`)?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  };
  // Which group's list is at the top of the scroll, under the summary: its colour is marked in the legend.
  const spy = () => {
    const scroller = body.current;
    if (!scroller) return;
    const line = scroller.getBoundingClientRect().top + (top.current?.offsetHeight ?? 0) + 8;
    let at: StorageKind | null = null;
    scroller.querySelectorAll<HTMLElement>("section.storage-group").forEach((s) => {
      if (s.getBoundingClientRect().top <= line) at = s.dataset.kind as StorageKind;
    });
    setCurrent(at);
  };

  const set = (ids: string[], on: boolean) => setTouched((t) => new Map([...t, ...ids.map((id) => [id, on] as const)]));
  const flip = (setter: typeof setOpen, kind: StorageKind) => setter((s) => (s.has(kind) ? new Set([...s].filter((k) => k !== kind)) : new Set([...s, kind])));
  // The rows in the order drawn, for a shift-click's range: blocked rows can't be ticked, so they never count.
  const drawn = groups.flatMap(({ kind, group }) => (folded.has(kind) ? [] : open.has(kind) ? group.open : group.open.slice(0, SHOWN)));
  const toggle = (item: StorageItem, range: boolean) => {
    const on = !isTicked(item, touched);
    set(range ? rangeOf(drawn.map((i) => i.id), anchor.current, item.id) : [item.id], on);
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
            <button onClick={onAsk} disabled={asked} title={asked ? "You've asked: Claude is working" : undefined}>
              Ask Claude to scan and suggest
            </button>
          )}
        </p>
      </TabEmpty>
    );
  }

  const purgeable = view.purgeable_bytes !== null && disk && disk.purgeable > 0 ? disk.purgeable : 0;
  return (
    <>
      <div className="review-bar storage-bar">
        <span className="storage-status" role="status">
          {view.scanning ? view.progress || "Scanning…" : view.scanned_at !== null ? `Scanned ${relativeTime(view.scanned_at)}` : ""}
        </span>
        <div className="spacer" />
        {onAsk && (
          <button className="ghost" onClick={onAsk} disabled={asked || view.scanning} title={asked ? "You've asked: Claude is working" : "Claude scans, then ticks what it thinks is safe and says why"}>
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
      {/* One scroll for everything between the bars at the top and bottom; the disk and its colours stay at the top of it. */}
      <div className="storage-body storage-disk" ref={body} onScroll={spy}>
        <div className="storage-top" ref={top}>
          {disk ? <DiskSummary f={disk} found={total} readout={parts.find((p) => p.kind === hot) ?? null} /> : <div className="storage-hero-head">Free space unknown.</div>}
          {parts.length > 0 && <KindBar parts={parts} hot={hot} current={current} onHot={setHot} onPick={goTo} />}
        </div>
        {(view.snapshots > 0 || view.notes.length > 0 || purgeable > 0) && (
          <div className="storage-notes">
            {purgeable > 0 && <p>{sizeText(purgeable)} more is purgeable: macOS frees it by itself when it needs the room.</p>}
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
        {items.length === 0 && !view.scanning && <div className="tests-note storage-empty">Nothing to clear was found.</div>}
        {groups.map(({ kind, title, hint, group }) => {
          const shut = folded.has(kind);
          const all = open.has(kind);
          const rows = all ? group.open : group.open.slice(0, SHOWN);
          return (
            <section key={kind} className={`storage-group${hot === kind ? " hot" : ""}`} aria-label={title} data-kind={kind} style={{ "--kind": kindColour(kind) } as CSSProperties}>
              <GroupHead
                title={title}
                hint={hint}
                group={group}
                state={tickState(group, touched)}
                selected={groupSelected(group, items, touched)}
                shut={shut}
                disabled={working}
                onTick={(on) => set(group.open.map((i) => i.id), on)}
                onFold={() => flip(setFolded, kind)}
              />
              {!shut && (
                <>
                  {rows.length > 0 && (
                    <ul className="storage-list" aria-label={`${title}: shift-click to select a range`}>
                      {rows.map((item) => (
                        <Row key={item.id} item={item} biggest={biggest} ticked={isTicked(item, touched)} disabled={working} onToggle={(range) => toggle(item, range)} />
                      ))}
                    </ul>
                  )}
                  {group.open.length > SHOWN && (
                    <button className="ghost storage-more" onClick={() => flip(setOpen, kind)}>
                      {all ? "Show fewer" : `Show all ${group.open.length}`}
                    </button>
                  )}
                  {group.blocked.length > 0 && (
                    <div className="storage-blocked">
                      <button className="storage-blocked-toggle" aria-expanded={showBlocked.has(kind)} onClick={() => flip(setShowBlocked, kind)}>
                        <span className="storage-chevron" aria-hidden>
                          <ChevronIcon />
                        </span>
                        {group.blocked.length} can't be deleted
                        <span className="storage-blocked-size">{sizeText(group.blockedBytes)}</span>
                      </button>
                      {showBlocked.has(kind) && (
                        <ul className="storage-list" aria-label={`${title} that can't be deleted`}>
                          {group.blocked.map((item) => (
                            <Row key={item.id} item={item} biggest={biggest} ticked={false} disabled onToggle={() => {}} />
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </>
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

/** The disk in one line: what is free now and what is free once the selection is deleted, and on the right what the scan found to
 * clear, or the kind the pointer is on. What goes to the Trash frees nothing yet, so it isn't counted. */
function DiskSummary({ f, found, readout }: { f: DiskFigures; found: number; readout: Segment | null }) {
  const upTo = f.upTo && f.frees > 0 ? "up to " : "";
  return (
    <section className="storage-hero" aria-label="Disk">
      <span className="storage-hero-used">
        <strong>{sizeText(f.free)}</strong> free of {sizeText(f.total)}
        {f.frees > 0 && (
          <>
            {" "}
            → <strong className="storage-hero-after">{`${upTo}${sizeText(f.freeAfter)}`}</strong> after deleting
          </>
        )}
      </span>
      <span className="storage-hero-found" aria-live="polite">
        {readout ? (
          <>
            <span className="storage-swatch" style={{ "--kind": kindColour(readout.kind) } as CSSProperties} aria-hidden />
            {readout.title} · {readout.selected > 0 ? `${sizeText(readout.selected)} of ${sizeText(readout.bytes)} selected` : sizeText(readout.bytes)}
          </>
        ) : (
          `${sizeText(found)} found to clear`
        )}
      </span>
    </section>
  );
}

/** What can be cleared as one bar split by kind, biggest first: the selected part of each kind is solid, the rest a wash of its colour.
 * Under it, the kinds as chips. A colour or a chip goes to its list; the chip of the list at the top of the scroll is marked. */
function KindBar({ parts, hot, current, onHot, onPick }: { parts: Segment[]; hot: StorageKind | null; current: StorageKind | null; onHot: (k: StorageKind | null) => void; onPick: (k: StorageKind) => void }) {
  const text = (p: Segment) => `${p.title}: ${sizeText(p.bytes)}${p.selected > 0 ? `, ${sizeText(p.selected)} selected` : ""}`;
  return (
    <div className="storage-kinds" onPointerLeave={() => onHot(null)}>
      <div className="storage-stack" role="img" aria-label={`What can be cleared, by kind. ${parts.map(text).join(". ")}`}>
        {parts.map((p) => (
          <div
            key={p.kind}
            className={`storage-seg${hot === p.kind ? " hot" : ""}${hot && hot !== p.kind ? " dim" : ""}`}
            data-kind={p.kind}
            style={{ width: `${p.width}%`, "--kind": kindColour(p.kind) } as CSSProperties}
            title={text(p)}
            onPointerEnter={() => onHot(p.kind)}
            onClick={() => onPick(p.kind)}
          >
            <span className="storage-seg-fill" style={{ width: `${p.bytes > 0 ? (p.selected / p.bytes) * 100 : 0}%` }} />
          </div>
        ))}
      </div>
      <ul className="storage-jump" aria-label="Storage kinds">
        {parts.map((p) => (
          <li key={p.kind}>
            <button
              className={`storage-jump-item${current === p.kind ? " current" : ""}${hot && hot !== p.kind ? " dim" : ""}`}
              style={{ "--kind": kindColour(p.kind) } as CSSProperties}
              title={`Go to ${p.title}`}
              aria-current={current === p.kind ? "location" : undefined}
              onPointerEnter={() => onHot(p.kind)}
              onFocus={() => onHot(p.kind)}
              onBlur={() => onHot(null)}
              onClick={() => onPick(p.kind)}
            >
              <span className="storage-swatch" aria-hidden />
              <span className="storage-legend-name">{p.title}</span>
              <span className="storage-legend-size">{sizeText(p.bytes)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A group's header: one tick for everything in it that can be deleted (a dash when only some is), its name, how much is selected of
 * what it holds, and a chevron that folds it. It sticks under the summary while its list scrolls. */
function GroupHead({ title, hint, group, state, selected, shut, disabled, onTick, onFold }: { title: string; hint: string; group: Group; state: "all" | "some" | "none"; selected: number; shut: boolean; disabled: boolean; onTick: (on: boolean) => void; onFold: () => void }) {
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (box.current) box.current.indeterminate = state === "some";
  }, [state]);
  const none = group.open.length === 0;
  return (
    <header className="storage-group-head">
      <span className="storage-check">
        <input ref={box} type="checkbox" checked={state === "all"} disabled={disabled || none} aria-label={`Select everything in ${title}`} title={none ? "Nothing here can be deleted" : state === "all" ? `Select nothing in ${title}` : `Select everything in ${title} that can be deleted`} onChange={() => onTick(state !== "all")} />
      </span>
      <button className="storage-group-toggle" aria-expanded={!shut} title={hint} onClick={onFold}>
        <span className={`storage-chevron${shut ? " shut" : ""}`} aria-hidden>
          <ChevronIcon />
        </span>
        <span className="storage-swatch" aria-hidden />
        <span className="storage-group-title">{title}</span>
        <span className="storage-group-count">{group.open.length}</span>
      </button>
      <span className="storage-group-size">
        {selected > 0 ? (
          <>
            <strong>{sizeText(selected)}</strong> of {sizeText(group.bytes)}
          </>
        ) : (
          sizeText(group.bytes)
        )}
      </span>
    </header>
  );
}

/** One item: tick, its name with what it is under it, a bar of its size against the biggest item of the scan, and its size. A warning
 * or Claude's reason gets its own line. The whole row ticks, and a shift-click ticks (or unticks) every row from the one clicked last. */
function Row({ item, biggest, ticked, disabled, onToggle }: { item: StorageItem; biggest: number; ticked: boolean; disabled: boolean; onToggle: (range: boolean) => void }) {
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
        <span className="storage-name" title={item.path}>
          {item.name}
        </span>
        {about && <div className="storage-meta">{about}</div>}
        {item.warning && <div className={`storage-warn risk-${item.risk}`}>{blocked ? `Can't be deleted: ${item.warning}` : item.warning}</div>}
        {item.suggestion && (
          <div className="storage-claude">
            <span className="storage-claude-tag">Claude</span> {item.suggestion}
          </div>
        )}
      </div>
      {/* Its size against the biggest item of the scan; the number beside it is its text alternative. */}
      <div className="storage-rowbar" aria-hidden>
        <span style={{ width: `${rowWidth(item.bytes, biggest)}%` }} />
      </div>
      <span className="storage-size">{sizeText(item.bytes)}</span>
    </li>
  );
}
