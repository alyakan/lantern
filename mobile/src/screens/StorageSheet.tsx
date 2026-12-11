import { useCallback, useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { RemoteStorage } from "../protocol/generated/RemoteStorage";
import { useController } from "../shell/hooks";
import { useAppLock } from "../shell/lockContext";
import { Button, Eyebrow, Num, Txt } from "../ui/components";
import { PressScale } from "../ui/motion";
import { BackPill } from "./ChangesPane";
import { Sheet, SheetPill } from "../ui/Sheet";
import { radius, space, useColors } from "../ui/theme";
import { bytesText, clearTotals, diskTone, kindText, scanState, usedShare } from "../view/storage";

/** How often what the Mac says is asked for again while it scans or clears. */
export const POLL_MS = 2000;
/** How long a finished clear is still told of. */
const REPORT_MS = 10 * 60 * 1000;

/**
 * The Mac's storage, from its settings sheet: how full the disk is, and the items of it that are safe to clear (caches, build
 * output, worktrees with nothing unsaved, simulator data), with a button that clears them. The Mac decides what is safe: it
 * clears only those of the listed items it still finds safe when asked, never anything else, whatever this phone sends. Clearing
 * asks Face ID (or Touch ID, never the passcode) first and then shows what it will clear, as for the terminal: unpairing this
 * phone is the kill switch. It is a button here and not a swipe, since a swipe in a sheet (a Modal) is not known to take a drag.
 */
export function StorageSheet({ onClose, onBack }: { onClose: () => void; /** Back to the Mac's sheet (Settings), once this one is away. */ onBack?: () => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { sync } = useController();
  const lock = useAppLock();
  const [data, setData] = useState<RemoteStorage | null>(null);
  // What went wrong with a scan or a clear, and (apart, so a good poll doesn't wipe the other) with asking what the Mac has.
  const [problem, setProblem] = useState<string | null>(null);
  const [loadProblem, setLoadProblem] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  // What the Mac said it started: it may take fewer than the list showed, so this is what the progress line says.
  const [started, setStarted] = useState<{ started: number; bytes: number } | null>(null);
  const live = useRef(true);
  // Back opens Settings once this sheet is away: iOS shows no sheet while another is still going.
  const back = useRef(false);

  const load = useCallback(async () => {
    try {
      const next = await sync.storage();
      if (!live.current) return;
      setData(next);
      setLoadProblem(null);
    } catch (e) {
      if (live.current) setLoadProblem((e as Error).message || "Couldn't reach your Mac.");
    }
  }, [sync]);

  useEffect(() => {
    live.current = true;
    void load();
    return () => {
      live.current = false;
    };
  }, [load]);

  const working = !!data && (data.scanning || data.deleting);
  useEffect(() => {
    if (!working) return;
    const t = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(t);
  }, [working, load]);

  const scan = async () => {
    setProblem(null);
    setBusy(true);
    try {
      await sync.storageScan();
      await load();
    } catch (e) {
      setProblem((e as Error).message || "The scan didn't start.");
    } finally {
      if (live.current) setBusy(false);
    }
  };

  const askClear = async () => {
    setProblem(null);
    const proof = await lock.verify("Clear safe items on your Mac");
    if (!live.current || proof === "cancelled") return;
    if (proof === "unavailable") return setProblem("Clearing needs Face ID (or Touch ID) set up on this phone, and it isn't. Turn it on in the phone's Settings.");
    if (proof !== "ok") return setProblem("That didn't work, so nothing was cleared. Try again.");
    setConfirming(true);
  };

  const clear = async () => {
    if (!data || busy) return;
    setBusy(true);
    setConfirming(false);
    try {
      const said = await sync.storageClear(data.items.map((i) => i.id));
      if (live.current) setStarted(said);
      await load();
    } catch (e) {
      if (live.current) setProblem((e as Error).message || "The Mac didn't start clearing.");
    } finally {
      if (live.current) setBusy(false);
    }
  };

  const now = Date.now();
  const used = data ? usedShare(data) : null;
  const tone = diskTone(used);
  const fill = tone === "stop" ? colors.stop : tone === "warn" ? colors.hi : colors.go;
  const scanned = data ? scanState(data.scanned_at, now) : null;
  const totals = data ? clearTotals(data.items) : null;
  const report = data?.report && now - data.report.at < REPORT_MS ? data.report : null;
  const canClear = !!data && !working && !busy && !!scanned?.fresh && data.items.length > 0;

  // The big number and its unit apart, as the board has them ("24 GB" free of "494").
  const free = data?.free_bytes != null ? bytesText(data.free_bytes) : null;
  const total = data?.total_bytes != null ? bytesText(data.total_bytes) : null;
  const totalShort = free && total && free.split(" ")[1] === total.split(" ")[1] ? total.split(" ")[0] : total;
  const bigTone = tone === "stop" ? colors.stop : tone === "warn" ? colors.hi : colors.ink;
  const status = data ? (data.scanning ? (data.progress ? `Scanning: ${data.progress}` : "Scanning…") : data.deleting ? (started ? `Clearing ${started.started} item${started.started === 1 ? "" : "s"}, about ${bytesText(started.bytes)}…` : "Clearing…") : scanned?.text) : null;

  return (
    <Sheet
      size="large"
      onClose={() => {
        onClose();
        if (back.current) onBack?.();
      }}
    >
      {(close, scroll) => (
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, paddingHorizontal: space.lg + 4, paddingTop: 14, paddingBottom: 8 }}>
            {onBack ? (
              <BackPill
                label="Settings"
                onPress={() => {
                  back.current = true;
                  close();
                }}
              />
            ) : (
              <Txt variant="title" accessibilityRole="header" style={{ fontSize: 28, lineHeight: 34, fontWeight: "800" }}>
                Storage
              </Txt>
            )}
            {onBack ? null : <SheetPill label="Close" onPress={close} />}
            {data && onBack && <ScanPill status={status} canScan={!working} label={data.scanned_at === null ? "Scan" : "Scan again"} busy={busy} onScan={() => void scan()} />}
          </View>
          {/* The sheet is tall, as the board's is, so Clear sits at its foot; it scrolls, so at large text Clear can still be reached. */}
          <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, paddingHorizontal: space.lg, paddingTop: 8, paddingBottom: insets.bottom + space.lg, gap: 14 }}>
          {data && !onBack && <ScanPill status={status} canScan={!working} label={data.scanned_at === null ? "Scan" : "Scan again"} busy={busy} onScan={() => void scan()} start />}
          {!data && !loadProblem && (
            <Txt variant="body" tone="ink2">
              Asking your Mac…
            </Txt>
          )}
          {data && (
            <>
              {free !== null && total !== null ? (
                <View accessible accessibilityLabel={`${free} free of ${total}`} style={{ gap: 10, marginTop: 4, marginHorizontal: 4 }}>
                  <View style={{ flexDirection: "row", alignItems: "baseline", flexWrap: "wrap", gap: 8 }}>
                    <Num size={56} color={bigTone} style={{ lineHeight: 60 }}>
                      {free}
                    </Num>
                    <Txt variant="body" tone="ink2" style={{ fontSize: 17, lineHeight: 22 }}>
                      free of {totalShort}
                    </Txt>
                  </View>
                  <View style={{ height: 10, borderRadius: 5, backgroundColor: colors.isDark ? "#39393d" : colors.rule, overflow: "hidden" }}>
                    <View testID="disk-fill" style={{ width: `${Math.max(2, Math.round((used ?? 0) * 100))}%`, height: 10, borderRadius: 5, backgroundColor: fill }} />
                  </View>
                </View>
              ) : (
                <Txt variant="body" tone="ink2">
                  Your Mac didn't say how much room it has.
                </Txt>
              )}
              {report && !working && (
                <Txt variant="small" tone={report.failed > 0 ? "stop" : "ink2"} accessibilityRole="alert">
                  {report.ok > 0 ? `Cleared ${report.ok} item${report.ok === 1 ? "" : "s"}, about ${bytesText(report.freed)}.` : "Nothing was cleared."}
                  {report.failed > 0 ? ` ${report.failed} couldn't be cleared (the Mac checks each one again first; the Storage tab says why).` : ""}
                </Txt>
              )}
              {data.items.length === 0 && !working && scanned?.fresh && (
                <Txt variant="body" tone="ink2">
                  Nothing is safe to clear right now.
                </Txt>
              )}
              {data.items.length > 0 && (
                <>
                  <View accessible accessibilityRole="header" accessibilityLabel={`Safe to clear: ${bytesText(totals?.bytes ?? 0)}`} style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", marginTop: 6, marginHorizontal: 4 }}>
                    <Eyebrow color={colors.go}>Safe to clear</Eyebrow>
                    <Num size={17} color={colors.go}>
                      {bytesText(totals?.bytes ?? 0)}
                    </Num>
                  </View>
                  <View testID="storage-items" style={{ borderRadius: 18, overflow: "hidden", backgroundColor: colors.isDark ? colors.raised : colors.card, borderWidth: colors.isDark ? 0 : 1, borderColor: colors.rule }}>
                    {data.items.map((i, n) => (
                      <View key={i.id}>
                        {n > 0 && <View style={{ height: StyleSheet.hairlineWidth, marginLeft: 14, backgroundColor: colors.rule }} />}
                        <View accessible accessibilityLabel={`${i.name}, ${kindText(i.kind)}, ${bytesText(i.bytes)}`} style={{ flexDirection: "row", gap: 10, alignItems: "center", minHeight: 54, paddingHorizontal: 14 }}>
                          <View style={{ flex: 1 }}>
                            <Txt variant="body" numberOfLines={1} style={{ fontSize: 16, lineHeight: 20, fontWeight: "600" }}>
                              {i.name}
                            </Txt>
                            <Txt variant="small" tone="ink2" numberOfLines={1} style={{ fontSize: 13, lineHeight: 16 }}>
                              {kindText(i.kind)} · {i.note}
                            </Txt>
                          </View>
                          <Num size={15}>
                            {bytesText(i.bytes)}
                          </Num>
                        </View>
                      </View>
                    ))}
                  </View>
                  {data.more > 0 && (
                    <Txt variant="small" tone="ink2" style={{ fontSize: 13, lineHeight: 18, marginHorizontal: 4 }}>
                      and {data.more} more on your Mac
                    </Txt>
                  )}
                </>
              )}
            </>
          )}
          {(problem ?? loadProblem) && (
            <Txt variant="small" tone="stop" accessibilityRole="alert">
              {problem ?? loadProblem}
            </Txt>
          )}
          {!data && loadProblem && (
            <Button
              label="Try again"
              kind="ghost"
              onPress={() => {
                setLoadProblem(null);
                void load();
              }}
            />
          )}
          {confirming && totals ? (
            <View style={{ gap: 8, marginTop: "auto" }}>
              <Txt variant="small" tone="ink2" style={{ fontSize: 15, lineHeight: 20, marginHorizontal: 4 }}>
                {`Clear ${totals.count} item${totals.count === 1 ? "" : "s"} on your Mac, about ${bytesText(totals.bytes)}? ${totals.trashBytes > 0 ? `${bytesText(totals.trashBytes)} of it goes to the Trash, which frees no room until it is emptied. ` : ""}The Mac checks each one again first and skips any that changed. Caches and build output come back by themselves.`}
              </Txt>
              <ClearButton text={`Clear ${bytesText(totals.bytes)}`} label={`Clear ${bytesText(totals.bytes)}`} onPress={() => void clear()} />
              <Button label="Cancel" kind="ghost" link onPress={() => setConfirming(false)} />
            </View>
          ) : (
            canClear && <ClearButton text={`Clear ${bytesText(totals?.bytes ?? 0)}`} label={`Clear safe items (${bytesText(totals?.bytes ?? 0)})`} hint="Asks for Face ID, then shows what it will clear." onPress={() => void askClear()} />
          )}
          {data && !working && !scanned?.fresh && data.scanned_at !== null && (
            <Txt variant="tiny" tone="ink3">
              The scan is more than an hour old, so scan again before clearing.
            </Txt>
          )}
          </ScrollView>
        </View>
      )}
    </Sheet>
  );
}

/** How fresh the scan is, with Scan after it, on one grey pill: "Scanned 12 min ago · Scan". Just the words while it works. */
function ScanPill({ status, canScan, label, busy, onScan, start = false }: { status: string | null | undefined; canScan: boolean; label: string; busy: boolean; onScan: () => void; start?: boolean }) {
  const colors = useColors();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", alignSelf: start ? "flex-start" : undefined, flexShrink: 1, height: 30, paddingLeft: 12, paddingRight: canScan ? 0 : 12, borderRadius: radius.pill, backgroundColor: colors.isDark ? "#7676803d" : colors.wash }}>
      <Txt variant="small" tone="ink2" numberOfLines={1} accessibilityLiveRegion="polite" style={{ flexShrink: 1, fontSize: 13, lineHeight: 16, fontWeight: "600" }}>
        {status}
      </Txt>
      {canScan && (
        <PressScale accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: busy }} disabled={busy} onPress={onScan} haptic="select" scaleTo={0.94} hitSlop={{ top: 8, bottom: 8, left: 0, right: 8 }} style={{ minHeight: 30, justifyContent: "center", paddingLeft: 0, paddingRight: 12 }}>
          <Txt variant="small" style={{ fontSize: 13, lineHeight: 16, fontWeight: "600" }}>
            {" · "}Scan
          </Txt>
        </PressScale>
      )}
    </View>
  );
}

/** The saffron button across the foot: "Clear 18.4 GB". */
function ClearButton({ text, label, hint, onPress }: { text: string; label: string; hint?: string; onPress: () => void }) {
  const colors = useColors();
  return (
    <PressScale accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint} onPress={onPress} haptic="select" scaleTo={0.97} style={{ minHeight: 52, marginTop: "auto", borderRadius: radius.pill, alignItems: "center", justifyContent: "center", backgroundColor: colors.hi, borderWidth: 1, borderColor: "#ffffff59", shadowColor: "#000", shadowOpacity: 0.5, shadowRadius: 28, shadowOffset: { width: 0, height: 8 } }}>
      <Txt variant="body" style={{ fontSize: 17, lineHeight: 22, fontWeight: "600", color: "#1a1712" }}>
        {text}
      </Txt>
    </PressScale>
  );
}
