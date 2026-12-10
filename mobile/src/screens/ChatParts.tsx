import { memo, useEffect, useMemo, useRef, useState, type ComponentProps, type ComponentRef, type ReactNode } from "react";
import { useRecyclingState } from "@shopify/flash-list";
import { useLayout } from "../shell/useLayout";
import { ActivityIndicator, Animated, Easing, Image, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import { Host, Image as SwiftImage, Menu, Button as MenuButton } from "@expo/ui/swift-ui";
import { accessibilityLabel, disabled as disabledMod } from "@expo/ui/swift-ui/modifiers";
import type { Item } from "../sync/reducer";
import * as Clipboard from "expo-clipboard";
import { useAccent } from "../ui/accent";
import { Button, Chip, Tag, Txt, WorkGlow } from "../ui/components";
import { barRoom } from "../ui/keyboard";
import { Magnifier, SearchContents, useSearchOpening, type BarSearch, type BarTool } from "./SearchBar";
import type { RemoteCommand } from "../protocol/generated/RemoteCommand";
import { matchCommands, slashQuery } from "../view/slash";
import { loadDraft, saveDraft } from "../drafts";
import { commandOf, commandTyped, isTerminal } from "../view/shell";
import { term } from "../ui/terminal";
import type { RemoteTodo } from "../protocol/generated/RemoteTodo";
import { PlanCard, SlashPicker, useSeed, type ComposeSeed } from "./ChatExtras";
import { useListInput } from "../ui/useListInput";
import { useReturnToSend } from "../ui/useReturnToSend";
import { useDictation } from "../ui/useDictation";
import { useAttachments } from "../ui/useAttachments";
import type { ImageSource } from "../platformImages";
import { MAX_IMAGES, photos, type PickedImage } from "../view/attachments";
import { Markdown, Marked } from "../ui/Markdown";
import { nativeTextAvailable } from "../ui/NativeProse";
import { bounce, buzz, FadeSlideIn, PopIn, PressScale, skips } from "../ui/motion";
import { Sheet, SheetBar } from "../ui/Sheet";
import { isLong, pastedPart } from "../view/paste";
import { LongMessage, PastedCards, PastedSheet } from "./PastedText";
import { AddCodeSheet } from "./AddCode";
import { PhotoViewer } from "./PhotoViewer";
import { MoreMenu, type MenuItem } from "../ui/MessageMenu";
import { DiffSkeleton, Dots } from "../ui/skeleton";
import { Chevron } from "../ui/Chevron";
import { ToolIcon } from "../ui/ToolIcon";
import { SwipeToAllow } from "../ui/SwipeToAllow";
import { COMPOSER_FILL, Glass, useGlass } from "../ui/Glass";
import { barButton, control, fonts, MIN_TARGET, radius, shadow, space, useBody, useColors } from "../ui/theme";
import { diffPreviewOf, fitsInline } from "../view/diffPreview";
import { approvalOf, fieldsOf, promptView } from "../view/prompts";
import { DiffPreviewCard } from "./DiffPreviewCard";
import { DiffView } from "./DiffView";
import { MarkupSheet } from "./MarkupSheet";
import { activityLine, lastLine, turnLine, type ActivityEntry, type Row, type StepChip, type TurnResult } from "../view/timeline";
import { hasResult, ResultMark, ResultPill } from "./TurnResult";
import { markRanges } from "../view/mark";
import { parseMarkdown, settledCuts } from "../view/markdown";
import type { PageAction } from "../view/pages";

/** How long after the last key a draft is written to the phone. */
export const DRAFT_SAVE_MS = 600;

/** "22:09": a message's time, in the phone's own way of writing it. */
export const timeOf = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

type UserItem = Extract<Item, { kind: "user" }>;

/** The room above each of your messages: a turn starts there, so a little more than between the rows inside one. */
const TURN_GAP = 22;

export const UserRow = memo(function UserRow({ menu, item, onActions, onRetry, queued = false, mark, showTime = true, saved }: { /** iOS's pop-up menu, from the three dots under the message. */ menu?: MenuItem[]; item: UserItem; /** The photos this phone kept of it, when the message no longer carries them (the Mac only says how many). */ saved?: string[]; /** Holding the message down: what can be done with it. */ onActions?: () => void; /** Sends it again, when it didn't go (not one with photos: this phone no longer holds them to send). */ onRetry?: () => void; /** Sent while Claude was busy, and not acted on yet. */ queued?: boolean; /** What a chat search looks for, marked in the words. */ mark?: string; /** Its time above it: the first message of a day, or one a while after the last (the rest say it when held down). */ showTime?: boolean }) {
  const colors = useColors();
  const failed = !!item.failed;
  // A page of pasted words is a card that opens, not a page in the chat (a chat search still finds it: it shows in full then).
  const long = !!item.text && !mark && isLong(item.text);
  const [reading, setReading] = useState(false);
  // The pictures to show: the ones just sent, or the ones this phone kept of an earlier message. A tap opens one whole.
  const pics = item.thumbs?.length ? item.thumbs : (saved ?? []);
  const [viewing, setViewing] = useState<number | null>(null);
  // A message with code or a table in it is as wide as a message gets. Hugging its words, the bubble was laid out once around
  // what scrolls sideways at no set width: it kept the height of its words wrapped a word to a line, a dark block over Claude's
  // reply under it (seen on the simulator).
  const wide = useMemo(() => !!item.text && parseMarkdown(item.text).some((b) => b.kind === "code" || b.kind === "table"), [item.text]);
  // Yours are on the right, Claude's words across the page from the left: who said what reads down the side.
  return (
    <View style={{ paddingHorizontal: space.lg, paddingTop: TURN_GAP, alignItems: "flex-end" }}>
      {item.at !== null && showTime && (
        <Txt variant="tiny" tone="ink3" style={{ marginBottom: 4, marginRight: 2 }}>
          {timeOf(item.at)}
        </Txt>
      )}
      <Pressable accessibilityLabel={`You: ${item.text}${item.images ? ` (${photos(item.images)})` : ""}`} accessibilityHint={onActions ? "Hold for copy, quote and more" : undefined} onLongPress={onActions && (() => { buzz("select"); onActions(); })} delayLongPress={350} style={{ alignItems: "flex-end", maxWidth: "100%", opacity: item.sending || item.held ? 0.6 : failed ? 0.75 : 1 }}>
        {/* The pictures themselves are only here on the phone that sent them (they went to Claude, not back): another time it is just how many. */}
        {pics.length > 0 && (
          // Above the words, as the Claude app lays them: tall pictures on their own, the message under them.
          <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8, marginBottom: item.text ? 6 : 0, maxWidth: "100%" }}>
            {pics.map((uri, i) => (
              <PressScale key={uri} accessibilityRole="button" accessibilityLabel={`Open photo ${i + 1}`} onPress={() => setViewing(i)} haptic="select" scaleTo={0.97} reach={false}>
                <Image accessibilityLabel={`Photo ${i + 1} you sent`} source={{ uri }} style={{ width: SENT_W, height: SENT_H, borderRadius: 16, backgroundColor: colors.card }} />
              </PressScale>
            ))}
          </View>
        )}
        {pics.length === 0 && !!item.images && (
          <Txt variant="small" tone="ink3" style={{ marginBottom: item.text ? 6 : 0 }}>
            {photos(item.images)} sent
          </Txt>
        )}
        {/* Your own message is read as Claude's is: a list you typed is a list, code is code. */}
        {!!item.text && (
          <View testID="your-bubble" style={{ backgroundColor: colors.raised, borderTopLeftRadius: 20, borderTopRightRadius: 20, borderBottomLeftRadius: 20, borderBottomRightRadius: 6, paddingHorizontal: 14, paddingVertical: 10, width: wide ? "85%" : undefined, maxWidth: "85%", borderWidth: failed ? 1.5 : 0, borderColor: colors.stop }}>
            {long ? <LongMessage text={item.text} onOpen={() => setReading(true)} /> : <Markdown text={item.text} voice="you" surface={colors.raised} selectable={!onActions} mark={mark} />}
          </View>
        )}
      </Pressable>
      {menu && !item.failed && !item.sending && <View style={{ alignSelf: "flex-end" }}><MoreMenu items={menu} color={colors.ink3} align="trailing" /></View>}
      {viewing !== null && <PhotoViewer uris={pics} first={viewing} onClose={() => setViewing(null)} />}
      {reading && <PastedSheet text={item.text} onClose={() => setReading(false)} />}
      {item.failed && (
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", flexWrap: "wrap", columnGap: 12, marginTop: 2, maxWidth: "85%" }}>
          <Txt variant="small" tone="stop" style={{ textAlign: "right", flexShrink: 1, paddingVertical: 4 }}>
            Not sent. {item.failed}
          </Txt>
          {onRetry && (
            <PressScale accessibilityRole="button" accessibilityLabel="Try again" accessibilityHint="Sends this message again" onPress={onRetry} haptic="select" scaleTo={0.94} style={{ minHeight: MIN_TARGET, justifyContent: "center" }}>
              <Txt variant="small" tone="cobalt" style={{ fontWeight: "700" }}>
                Try again
              </Txt>
            </PressScale>
          )}
        </View>
      )}
      {item.held && (
        <Txt variant="tiny" tone="ink3" accessibilityLabel="Waiting for your Mac: it's sent once your Mac is back" style={{ marginTop: 4, marginRight: 2 }}>
          Waiting for your Mac · sends when it's back
        </Txt>
      )}
      {queued && !item.failed && !item.held && (
        <Txt variant="tiny" tone="ink3" accessibilityLabel="Queued: Claude reads it after this step" style={{ marginTop: 4, marginRight: 2 }}>
          Queued · Claude reads it after this step
        </Txt>
      )}
    </View>
  );
});

/** How tall a summary card's text is before "Show all" (a long one is clipped to this). */
const SUMMARY_COLLAPSED = 230;
/**
 * How tall each summary's words came out, by the words: a cell the list draws again for a summary already seen starts at its
 * size. Scrolling up through a chat draws its cells anew, and a long summary laid out whole and then clipped moved everything
 * under the reader's finger, one summary after another, as if the chat pulled them back down. By the words and the width they were
 * laid out at (a turned iPad or larger text lays them out differently), and only the latest are kept (the oldest goes first).
 */
const summaryHeights = new Map<string, number>();
export const SUMMARY_HEIGHTS_KEPT = 300;
const rememberHeight = (key: string, h: number) => {
  summaryHeights.delete(key);
  summaryHeights.set(key, h);
  if (summaryHeights.size > SUMMARY_HEIGHTS_KEPT) summaryHeights.delete(summaryHeights.keys().next().value as string);
};
/** About how many characters fill a clipped summary on a phone: a summary not measured yet that is longer is taken as long. */
const SUMMARY_LONG_CHARS = 600;

/**
 * What a turn did, as a card: the turn's closing message when it did real work (see summaryOf), with how long it took, what
 * it changed and ran as chips (the edits one lists their diffs), a Copy, and a long one clipped to a few lines with Show all.
 */
export const SummaryRow = memo(function SummaryRow({ menu, row, onFiles, onActions, mark, onFile, onQuote, onResult }: { menu?: MenuItem[]; row: Extract<Row, { kind: "summary" }>; onFiles: (files: string[]) => void; /** The result pill was tapped: the screen opens "What this turn did" (a sheet drawn inside a list's cell would go with the cell). */ onResult?: (result: TurnResult, took: string | null) => void; onActions?: () => void; /** Words picked in it were quoted from the selection's menu (native text only). */ onQuote?: (text: string) => void; /** What a chat search looks for: marked in the words, and the card shown whole so it can be seen. */ mark?: string; /** A file the turn edited, named in the words, was tapped. */ onFile?: (path: string) => void }) {
  const colors = useColors();
  // Where the system draws the words, holding them selects (the message's actions are its three dots).
  const native = nativeTextAvailable() && !mark;
  // A list cell drawn again for another summary starts that one afresh (see useRecyclingState).
  const [full, setFull] = useRecyclingState(false, [row.key]);
  const { width, fontScale } = useWindowDimensions();
  const heightKey = `${Math.round(width)}:${fontScale}:${row.item.text}`;
  const [height, setHeight] = useRecyclingState<number | null>(() => summaryHeights.get(heightKey) ?? null, [row.key, heightKey]);
  const [copied, setCopied] = useRecyclingState(false, [row.key]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const measured = (h: number) => {
    rememberHeight(heightKey, h);
    setHeight(h);
  };
  // Until it is measured, its length says: its Show all is there from the first drawing, not added under it a moment later.
  const long = height !== null ? height > SUMMARY_COLLAPSED + 50 : row.item.text.length > SUMMARY_LONG_CHARS;
  // Until its words are measured it is held at the clipped height: one that turns out short grows a little, where one laid out
  // whole and then clipped shrank by a screen or more.
  const clipped = (long || height === null) && !full && !mark;
  const took = row.durationMs ? turnLine({ kind: "turn", id: "", isError: false, result: null, durationMs: row.durationMs }).text.replace("Finished in ", "") : null;
  const copy = () => {
    void Promise.resolve(Clipboard.setStringAsync(row.item.text)).catch(() => {});
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  };
  // As Saffron & Ink sets a summary: no card round it, the turn's result as one pill first, then the words with their first
  // line as the lead, their headings as eyebrows and their bullets in saffron; a long one folds to Show all.
  return (
    <View style={{ paddingHorizontal: space.lg, paddingTop: 14 }}>
      <View accessibilityLabel="Summary of the work" style={{ gap: 12 }}>
        {hasResult(row.result) && <ResultPill result={row.result} onPress={() => (onResult ? onResult(row.result, took) : onFiles(row.result.files.map((f) => f.path)))} />}
        <Pressable onLongPress={onActions && !native ? () => { buzz("select"); onActions(); } : undefined} delayLongPress={350} accessibilityHint={onActions && !native ? "Hold for copy, quote and more" : undefined} style={{ maxHeight: clipped ? SUMMARY_COLLAPSED : undefined, overflow: "hidden" }}>
          <View testID="summary-words" onLayout={(e) => measured(e.nativeEvent.layout.height)}>
            <Markdown text={row.item.text} voice="reply" summary selectable={!onActions} mark={mark} files={row.files} onFile={onFile} surface={colors.paper} native onQuote={onQuote} />
          </View>
          {/* The cut is softened: strips of the page's own colour, more and more of it. */}
          {long && clipped && (
            <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 44 }}>
              {[0.25, 0.5, 0.75, 0.95].map((a) => (
                <View key={a} style={{ flex: 1, backgroundColor: `${colors.paper}${Math.round(a * 255).toString(16).padStart(2, "0")}` }} />
              ))}
            </View>
          )}
        </Pressable>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
          {long && (
            <PressScale accessibilityRole="button" accessibilityLabel={full ? "Show less" : "Show all"} accessibilityState={{ expanded: full }} onPress={() => setFull(!full)} hitSlop={6} haptic="select" scaleTo={0.96} style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 32, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: colors.card }}>
              <Txt variant="small" tone="ink2" style={{ fontSize: 15 }}>
                {full ? "Show less" : "Show all"}
              </Txt>
              <Chevron open={full} size={6} />
            </PressScale>
          )}
          <PressScale accessibilityRole="button" accessibilityLabel={copied ? "Copied" : "Copy summary"} onPress={copy} hitSlop={6} haptic="light" scaleTo={0.92} style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 32, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: colors.card }}>
            <ToolIcon name="copy" color={copied ? colors.go : colors.ink2} />
            <Txt variant="small" style={{ fontSize: 15, color: copied ? colors.go : colors.ink2 }}>
              {copied ? "Copied" : "Copy"}
            </Txt>
          </PressScale>
          {!!took && (
            <Txt variant="small" tone="ink3" style={{ fontSize: 15 }}>
              {took}
            </Txt>
          )}
        </View>
      </View>
      {/* The three dots sit under it, at its left edge. */}
      {menu && (
        <View style={{ alignSelf: "flex-start", marginTop: 4 }}>
          <MoreMenu items={menu} color={colors.ink3} align="leading" />
        </View>
      )}
    </View>
  );
});

/** A caret at the end of words still coming in (not inside a code block that is still open, where it would read as code). */
export function withCaret(text: string): string {
  const fences = (text.match(/^\s*```/gm) ?? []).length;
  return fences % 2 === 1 ? text : `${text.trimEnd()} ▍`;
}

export const AssistantRow = memo(function AssistantRow({ menu, item, onActions, mark, files, onFile, last = false, onQuote }: { menu?: MenuItem[]; item: Extract<Item, { kind: "assistant" }>; onActions?: () => void; /** Words picked in it were quoted from the selection's menu (native text only). */ onQuote?: (text: string) => void; /** What a chat search looks for, marked in the words. */ mark?: string; /** The files its turn edited: a path to one of them in the words opens its diff. */ files?: string[]; onFile?: (path: string) => void; /** The chat's last reply, finished: Copy and More sit under it, as the Claude app has them. */ last?: boolean }) {
  const colors = useColors();
  // Where the system draws the words, holding them selects (the message's actions are its three dots, or More under the last).
  const native = nativeTextAvailable() && !mark;
  return (
    <Pressable accessibilityHint={onActions && !native ? "Hold for copy, quote and more" : undefined} onLongPress={onActions && !native ? () => { buzz("select"); onActions(); } : undefined} delayLongPress={350} style={{ paddingHorizontal: space.lg, paddingTop: 12 }}>
      <Blocks text={item.text} streaming={!!item.streaming} selectable={!onActions} mark={mark} files={files} onFile={onFile} native onQuote={onQuote} />
      {last && !item.streaming && <ReplyActions text={item.text} onMore={onActions} menu={menu} />}
      {!last && !item.streaming && menu && <View style={{ alignSelf: "flex-start", marginTop: -4 }}><MoreMenu items={menu} color={colors.ink3} align="leading" /></View>}
    </Pressable>
  );
});

/** Copy and More under a reply, small and quiet. */
function ReplyActions({ text, onMore, menu }: { text: string; onMore?: () => void; menu?: MenuItem[] }) {
  const colors = useColors();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const copy = () => {
    void Promise.resolve(Clipboard.setStringAsync(text)).catch(() => {});
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  };
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingTop: 6, marginLeft: -10 }}>
      <PressScale accessibilityRole="button" accessibilityLabel={copied ? "Copied" : "Copy reply"} onPress={copy} haptic="light" scaleTo={0.9} style={{ minHeight: MIN_TARGET, minWidth: MIN_TARGET, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 4 }}>
        <ToolIcon name="copy" color={colors.ink3} />
        {copied && (
          <Txt variant="small" tone="ink3">
            Copied
          </Txt>
        )}
      </PressScale>
      {onMore && menu ? (
        <MoreMenu items={menu} color={colors.ink3} />
      ) : onMore && (
        <PressScale accessibilityRole="button" accessibilityLabel="More" onPress={onMore} haptic="select" scaleTo={0.9} style={{ minHeight: MIN_TARGET, minWidth: MIN_TARGET, alignItems: "center", justifyContent: "center" }}>
          <ToolIcon name="more" color={colors.ink3} />
        </PressScale>
      )}
    </View>
  );
}

/**
 * A reply cut into its blocks (see settledCuts), each its own Markdown keyed by where it starts: while it streams, the ones
 * that are done are parsed and laid out once, and only the last is again for each word. Spaced as one Markdown spaces its
 * blocks, and drawn this way when done too, so nothing moves when the reply ends.
 */
function Blocks({ text, streaming, ...rest }: { text: string; streaming: boolean; selectable: boolean; mark?: string; files?: string[]; onFile?: (path: string) => void; native?: boolean; onQuote?: (text: string) => void }) {
  const starts = [0, ...settledCuts(text)];
  return (
    <View style={{ gap: 8 }}>
      {starts.map((start, i) => {
        const part = text.slice(start, starts[i + 1] ?? text.length);
        return <Markdown key={start} text={streaming && i === starts.length - 1 ? withCaret(part) : part} voice="reply" {...rest} />;
      })}
    </View>
  );
}

/** Where a new day starts in the chat: its name, small, between two hairlines. */
export const DayRow = memo(function DayRow({ label }: { label: string }) {
  const colors = useColors();
  return (
    <View accessibilityRole="header" style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: space.xl, paddingTop: 22, paddingBottom: 2 }}>
      <View style={{ flex: 1, height: 1, backgroundColor: colors.rule }} />
      <Txt variant="tiny" tone="ink3" style={{ fontWeight: "700", letterSpacing: 0.4 }}>
        {label}
      </Txt>
      <View style={{ flex: 1, height: 1, backgroundColor: colors.rule }} />
    </View>
  );
});

/** A wavy line, as the Claude app draws the break where a conversation was compacted. */
function Squiggle({ color }: { color: string }) {
  // A wave a few points tall, repeated across a fixed width and stretched to the room there is.
  const d = `M0 5 ${Array.from({ length: 50 }, () => "q4 -5 8 0 t8 0").join(" ")}`;
  return (
    <View accessibilityElementsHidden style={{ flex: 1, height: 10 }}>
      <Svg width="100%" height="10" viewBox="0 0 1600 10" preserveAspectRatio="none">
        <Path d={d} stroke={color} strokeWidth={1} fill="none" />
      </Svg>
    </View>
  );
}

/** Where the conversation was compacted, between two wavy lines: what came before is a summary now. While it runs (a minute or so), it says so. */
export const CompactRow = memo(function CompactRow({ item }: { item: Extract<Item, { kind: "compact" }> }) {
  const colors = useColors();
  const running = item.state === "running";
  const label = running ? "Compacting the chat…" : item.state === "done" ? "Compacted conversation" : "Compacting stopped";
  return (
    <View accessible accessibilityRole={running ? "progressbar" : "text"} accessibilityLabel={label} style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: space.xl, paddingVertical: 18 }}>
      <Squiggle color={colors.rule} />
      {running && <ActivityIndicator size="small" color={colors.ink3} />}
      <Txt tone="ink3">{label}</Txt>
      <Squiggle color={colors.rule} />
    </View>
  );
});

/**
 * What the user's post-hook made Claude say and do after its answer, folded into one quiet line ("Post-hook · The brain is
 * updated."), so the answer is the last thing read. Tapped, it opens to the hook's words and its steps.
 */
export const HookRow = memo(function HookRow({ row, onFiles, onOutput }: { row: Extract<Row, { kind: "hook" }>; onFiles: (files: string[]) => void; onOutput?: (step: { id: string; text: string }) => void }) {
  const colors = useColors();
  const [open, setOpen] = useRecyclingState(false, [row.key]);
  // While it runs, what it has done so far (or said last), so a long one doesn't look stuck.
  const line = row.going ? lastLine(row.said) || row.chips.map((c) => c.label).join(", ") || "Running…" : lastLine(row.said) || "Done";
  return (
    <View style={{ paddingHorizontal: space.lg, paddingTop: 10 }}>
      <PressScale accessibilityRole="button" accessibilityLabel={`Post-hook: ${row.text}. ${line}`} accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} haptic="select" scaleTo={0.98} style={{ flexDirection: "row", alignItems: "center", gap: 8, alignSelf: "flex-start", maxWidth: "100%", paddingVertical: 4 }}>
        {row.going ? <Dots /> : <Chevron open={open} size={6} />}
        <Txt variant="small" tone="ink3" numberOfLines={1} style={{ flexShrink: 1 }}>
          <Txt variant="small" tone="ink3" style={{ fontWeight: "700" }}>
            Post-hook
          </Txt>
          {` · ${line}`}
        </Txt>
      </PressScale>
      {open && (
        <FadeSlideIn from={6} ms={180}>
          <View style={{ marginTop: 6, paddingLeft: 12, borderLeftWidth: 2, borderLeftColor: colors.rule, gap: 8 }}>
            <Txt variant="tiny" tone="ink3">
              {row.text}
            </Txt>
            {row.chips.length > 0 && <StepsRow rowKey={row.key} chips={row.chips} onFiles={onFiles} onOutput={onOutput} took={null} inset={0} />}
            {!!row.said && <Markdown text={row.said} />}
          </View>
        </FadeSlideIn>
      )}
    </View>
  );
});

/** No notes: the same list every time, so a row without any is not drawn again. */
const NO_NOTES: string[] = [];

/**
 * A run of steps. With `entries` (the chat's own) it is one quiet line that opens the Activity sheet; without (a hook's steps) it
 * is the row of chips that open in place.
 */
export const StepsRow = memo(function StepsRow(props: ComponentProps<typeof ChipsRow> & { entries?: ActivityEntry[]; /** The line was tapped: the screen opens the Activity sheet for this run of steps (a sheet drawn inside a list's cell would go with the cell). */ onActivity?: () => void }) {
  return props.entries ? <ActivityLine {...props} onActivity={props.onActivity} /> : <ChipsRow {...props} />;
});

/** The quiet line a run of steps becomes: what it did, in a few words (the three that matter most), and a › that opens everything in order. */
const ActivityLine = memo(function ActivityLine({ chips, notes = NO_NOTES, files, onFile, mark, took = null, inset = space.lg, onActivity }: ComponentProps<typeof ChipsRow> & { onActivity?: () => void }) {
  const colors = useColors();
  const line = activityLine(chips);
  const marked = !!mark && notes.some((n) => markRanges(n, mark).length > 0);
  return (
    <View style={{ paddingHorizontal: inset, paddingTop: 4 }}>
      {/* The turn's steps as one pill, as Saffron & Ink draws them: its mark (still going, failed or done), what it did in a few
          words, and a chevron to everything in order. */}
      <PressScale accessibilityRole="button" accessibilityLabel={`${line.text}. Open what happened`} onPress={onActivity} haptic="select" scaleTo={0.97} style={{ alignSelf: "flex-start", maxWidth: "100%", flexDirection: "row", alignItems: "center", gap: 8, minHeight: 36, paddingHorizontal: 14, borderRadius: radius.pill, backgroundColor: colors.card, marginVertical: 4 }}>
        {line.running ? (
          <View testID="activity-busy">
            <Dots color={colors.working} />
          </View>
        ) : (
          <ResultMark bad={line.bad} size={16} />
        )}
        <Txt variant="small" tone="ink2" numberOfLines={1} style={{ flexShrink: 1, fontSize: 15, lineHeight: 20 }}>
          {line.text}
        </Txt>
        {!!took && (
          <Txt variant="small" tone="ink3" accessibilityLabel={`Finished in ${took}`} style={{ fontSize: 15 }}>
            · {took}
          </Txt>
        )}
        <Chevron open={false} size={6} />
      </PressScale>
      {marked && (
        // A chat search that finds its words in a message shows them here, marked, without opening the sheet.
        <View accessibilityLabel="Messages" style={{ backgroundColor: colors.card, borderColor: colors.rule, borderWidth: 1, borderRadius: radius.inner, padding: 10, gap: 10 }}>
          {notes.map((n, i) => (
            <Markdown key={i} text={n} mark={mark} files={files} onFile={onFile} surface={colors.card} />
          ))}
        </View>
      )}
    </View>
  );
});

const ChipsRow = memo(function ChipsRow({ rowKey, chips, notes = NO_NOTES, files, onFile, mark, onFiles, onOutput, took = null, inset = space.lg }: { /** Which row of steps this is: a list's cell drawn again for another row starts afresh (its chips don't pop). */ rowKey?: string; chips: StepChip[]; /** What the agent said between these steps: a chip of its own ("2 messages") opens to them. */ notes?: string[]; /** What a chat search looks for: notes that say it are shown open, with it marked. */ mark?: string; /** The files the turn edited, and what a tap on one named in the notes does. */ files?: string[]; onFile?: (path: string) => void; onFiles: (files: string[]) => void; /** Present when the Mac can say what a step printed: a tap on one of a chip's lines asks. */ onOutput?: (step: { id: string; text: string }) => void; /** How long the turn took, at the end of the row, once it has ended ("42 s"). */ took?: string | null; inset?: number }) {
  const colors = useColors();
  // A grouped chip ("Ran 5 commands") opens to what it stands for, one line each.
  const [open, setOpen] = useRecyclingState<string | null>(null, [rowKey]);
  const opened = chips.find((c) => c.key === open && c.items);
  const notesOpen = notes.length > 0 && (open === "notes" || (!!mark && notes.some((n) => markRanges(n, mark).length > 0)));
  // The chips there when the row was first drawn just are; one that comes after (a new kind of step) pops in. A cell the list reuses
  // for another row is that row's first drawing.
  const seen = useRef<{ row: string | undefined; keys: Set<string> }>({ row: rowKey, keys: new Set(chips.map((c) => c.key)) });
  if (seen.current.row !== rowKey) seen.current = { row: rowKey, keys: new Set(chips.map((c) => c.key)) };
  const first = seen.current.keys;
  return (
    <View style={{ paddingHorizontal: inset, paddingTop: 10, gap: 8 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
        {chips.map((c) => {
          const chip = (
            <Chip key={c.key} tone={c.tone} busy={!!c.running} chevron={c.items ? (open === c.key ? "open" : "closed") : undefined} onPress={c.files ? () => onFiles(c.files!) : c.items ? () => setOpen(open === c.key ? null : c.key) : undefined}>
              {c.label}
            </Chip>
          );
          return first.has(c.key) ? chip : <PopIn key={c.key}>{chip}</PopIn>;
        })}
        {notes.length > 0 && (
          <Chip key="notes" tone="plain" chevron={notesOpen ? "open" : "closed"} onPress={() => setOpen(open === "notes" ? null : "notes")}>
            {notes.length === 1 ? "1 message" : `${notes.length} messages`}
          </Chip>
        )}
        {!!took && (
          <Txt variant="tiny" tone="ink3" accessibilityLabel={`Finished in ${took}`} style={{ marginLeft: 2 }}>
            · {took}
          </Txt>
        )}
      </View>
      {notesOpen && (
        <FadeSlideIn>
          <View accessibilityLabel="Messages" style={{ backgroundColor: colors.card, borderColor: colors.rule, borderWidth: 1, borderRadius: radius.inner, padding: 10, gap: 10 }}>
            {notes.map((n, i) => (
              <Markdown key={i} text={n} mark={mark} files={files} onFile={onFile} surface={colors.card} />
            ))}
          </View>
        </FadeSlideIn>
      )}
      {opened?.items && (
        <FadeSlideIn>
          <View accessibilityLabel={opened.label} style={{ backgroundColor: colors.card, borderColor: colors.rule, borderWidth: 1, borderRadius: radius.inner, padding: 10, gap: 6 }}>
            {opened.items.map((it, i) => {
              const line = (
                <Txt variant="mono" tone={it.bad ? "stop" : "ink2"} numberOfLines={3} style={{ fontSize: 12, lineHeight: 17 }}>
                  {it.text}
                </Txt>
              );
              // A step's output can be asked for only where the Mac sends it: not for a chip of "other tools".
              return onOutput && opened.key !== "other" ? (
                <PressScale key={i} accessibilityRole="button" accessibilityLabel={`${it.text}. See what it printed`} onPress={() => onOutput({ id: it.id, text: it.text })} hitSlop={4}>
                  {line}
                </PressScale>
              ) : (
                <View key={i}>{line}</View>
              );
            })}
          </View>
        </FadeSlideIn>
      )}
    </View>
  );
});

/** A Step-by-step page: its heading as a card, the start of it, and (while it is the live one) its buttons. */
export const PageRow = memo(function PageRow({ row, answered, onAction, mark, paged = false, onFile }: { row: Extract<Row, { kind: "page" }>; answered: boolean; onAction: (a: PageAction) => void; /** A file its turn edited was tapped (named in its words, or in the list under it). */ onFile?: (path: string) => void; /** What a chat search looks for, marked in the words; a page cut short is shown whole. */ mark?: string; /** On a page of its own (Step by step's pages): shown whole, and its buttons are at the end of the page, not here. */ paged?: boolean }) {
  const colors = useColors();
  const [open, setOpen] = useRecyclingState(false, [row.key]);
  const { page } = row;
  // A page is cut short unless it was opened or a search is marking it (the words looked for may be in the part cut).
  const cut = page.body.length >= 260 && !open && !mark && !paged;
  const body = cut ? `${page.body.slice(0, 240).trimEnd()}…` : page.body;
  return (
    <View style={{ paddingHorizontal: space.lg, paddingTop: 12 }}>
      <View style={[{ backgroundColor: colors.card, borderRadius: radius.block, padding: 14, gap: 6 }, shadow.card, { shadowOpacity: 0.06 }]}>
        <Txt variant="small" tone="cobalt" style={{ fontWeight: "700" }}>
          <Marked text={page.kicker} mark={mark} />
        </Txt>
        <Txt variant="heading">
          <Marked text={page.title} mark={mark} />
        </Txt>
        {!!body && <Markdown text={body} mark={mark} files={row.files} onFile={onFile} surface={colors.card} />}
        {page.body.length >= 260 && !paged && (
          <PressScale accessibilityRole="button" onPress={() => setOpen(!open)} hitSlop={8}>
            <Txt variant="small" tone="cobalt">
              {cut ? "Show the whole page" : "Show less"}
            </Txt>
          </PressScale>
        )}
        {/* On a page of its own, the files the step changed, each a link to its change: whether or not its words name them. */}
        {paged && onFile && row.files.length > 0 && (
          <View style={{ marginTop: 6, gap: 2 }}>
            <Txt variant="tiny" tone="ink3" accessibilityRole="header" style={{ fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.5 }}>
              Changed in this step
            </Txt>
            {row.files.map((f) => (
              <PressScale key={f} accessibilityRole="link" accessibilityLabel={f.split("/").pop() ?? f} accessibilityHint="Shows what changed in this file" onPress={() => onFile(f)} hitSlop={4} style={{ paddingVertical: 4 }}>
                <Txt variant="small" tone="cobalt" numberOfLines={1} ellipsizeMode="head" style={{ textDecorationLine: "underline" }}>
                  {f.split("/").slice(-3).join("/")}
                </Txt>
              </PressScale>
            ))}
          </View>
        )}
        {row.live && !answered && !paged && page.actions.length > 0 && (
          <View style={{ flexDirection: "row", gap: 8, marginTop: 6 }}>
            {page.actions.map((a) => (
              <Button key={a.label} label={a.label} kind={a.primary ? "ink" : "ghost"} style={{ flex: 1 }} onPress={() => onAction(a)} />
            ))}
          </View>
        )}
      </View>
    </View>
  );
});

/**
 * The newest page's buttons, floating on the right just above the message box, so the next step is a press away wherever the
 * page is scrolled to. They stay while the step is talked about, until one is pressed. Long ones (or large text) wrap to a
 * second row; `onHeight` says how tall they are, so the page can make room for them under its last line.
 */
export function PageActionsFloat({ actions, onAction, lift = 0, onHeight }: { actions: PageAction[]; onAction: (a: PageAction) => void; /** How far above the bottom of its box it sits, where the message box floats over the page. */ lift?: number; onHeight?: (h: number) => void }) {
  return (
    // The row is as wide as the screen so long buttons can wrap; only the buttons take touches, so a drag or a tap beside them reaches the page.
    <FadeSlideIn glass from={8} ms={160} style={{ position: "absolute", left: 14, right: 14, bottom: 10 + lift, pointerEvents: "box-none" }}>
      <View pointerEvents="box-none" testID="page-actions" accessibilityLabel="This page's buttons" onLayout={(e) => onHeight?.(e.nativeEvent.layout.height)} style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 }}>
        {actions.map((a) =>
          a.primary ? (
            <Button key={a.label} label={a.label} style={[shadow.float, { shadowOpacity: 0.18 }]} onPress={() => onAction(a)} />
          ) : (
            <PressScale key={a.label} accessibilityRole="button" accessibilityLabel={a.label} onPress={() => onAction(a)} scaleTo={0.95}>
              <Glass lift={0.16} style={{ minHeight: MIN_TARGET, borderRadius: radius.pill, paddingHorizontal: space.lg, alignItems: "center", justifyContent: "center" }}>
                <Txt variant="body" style={{ fontWeight: "700" }}>
                  {a.label}
                </Txt>
              </Glass>
            </PressScale>
          ),
        )}
      </View>
    </FadeSlideIn>
  );
}

/** Who answered a prompt, in words: you, the Mac, or another phone. */
export function answeredBy(by: string | null, me: string | null): string {
  if (by === "desktop") return "on your Mac";
  if (by && me && by === me) return "from this phone";
  if (by?.startsWith("phone-")) return "on another phone";
  return "";
}

/** The small card a decision leaves behind: a mark in its colour, what was asked, and how it went. */
function DecisionCard({ title, status, mark, details }: { title: string; status: string; mark: "check" | "cross" | "dash"; /** What was asked, shown when the card is tapped open. */ details?: ReactNode }) {
  const colors = useColors();
  const [open, setOpen] = useState(false);
  const color = mark === "check" ? colors.go : mark === "cross" ? colors.stop : colors.ink3;
  const head = (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: color, alignItems: "center", justifyContent: "center" }}>
        {mark === "check" ? <View style={{ width: 10, height: 6, marginTop: -2, borderLeftWidth: 2, borderBottomWidth: 2, borderColor: colors.white, transform: [{ rotate: "-45deg" }] }} /> : mark === "cross" ? <Txt variant="small" tone="white" style={{ fontWeight: "800", lineHeight: 16 }}>×</Txt> : <View style={{ width: 10, height: 2, backgroundColor: colors.white }} />}
      </View>
      <View style={{ flex: 1 }}>
        <Txt variant="small" numberOfLines={open ? undefined : 1} style={{ fontWeight: "700" }}>
          {title}
        </Txt>
        <Txt variant="tiny" tone="ink2">
          {status}
        </Txt>
      </View>
      {!!details && <Chevron open={open} size={6} />}
    </View>
  );
  return (
    <View style={{ backgroundColor: colors.card, borderColor: colors.rule, borderWidth: 1, borderRadius: radius.inner, paddingVertical: 10, paddingHorizontal: 12, gap: 10 }}>
      {details ? (
        <PressScale accessibilityRole="button" accessibilityLabel={`${title}, ${status}`} accessibilityHint={open ? "Hides what was asked" : "Shows what was asked"} accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} hitSlop={4}>
          {head}
        </PressScale>
      ) : (
        head
      )}
      {open && !!details && <FadeSlideIn>{details}</FadeSlideIn>}
    </View>
  );
}

/** How many lines of a field of what was asked show on a decided card. */
const DECIDED_FIELD_LINES = 12;

/** What a decided prompt asked, for its card opened: the plan or the reason in words, the change, the questions, or each field it was given. */
function DecisionDetails({ item }: { item: Extract<Item, { kind: "prompt" }> }) {
  const approval = approvalOf(item.toolName, item.input);
  const view = promptView(item.toolName, item.input);
  if (approval || item.toolName === "ExitPlanMode") return view.detail ? <Markdown text={view.detail} /> : null;
  if (view.kind === "question")
    return (
      <View style={{ gap: 4 }}>
        {view.questions.map((q, i) => (
          <Txt key={i} variant="small" tone="ink2">
            {q.question}
          </Txt>
        ))}
      </View>
    );
  const preview = diffPreviewOf(item.toolName, item.input);
  if (preview) return <DiffPreviewCard preview={preview} file={null} tone="paper" />;
  const fields = fieldsOf(item.input);
  if (!fields.length) return null;
  return (
    <View style={{ gap: 8 }}>
      {fields.map((f) => (
        <View key={f.label} style={{ gap: 2 }}>
          <Txt variant="tiny" tone="ink3">
            {f.label}
          </Txt>
          <Txt variant="mono" tone="ink2" selectable numberOfLines={DECIDED_FIELD_LINES} style={{ fontSize: 12, lineHeight: 17 }}>
            {f.value}
          </Txt>
        </View>
      ))}
    </View>
  );
}

/** Whether a decided prompt has anything to show when opened. */
function hasDetails(item: Extract<Item, { kind: "prompt" }>): boolean {
  const approval = approvalOf(item.toolName, item.input);
  const view = promptView(item.toolName, item.input);
  if (approval || item.toolName === "ExitPlanMode") return !!view.detail;
  if (view.kind === "question") return view.questions.length > 0;
  return !!diffPreviewOf(item.toolName, item.input) || fieldsOf(item.input).length > 0;
}

/** How long the open card takes to close in to the card a decision leaves, and how long to wait for that card to be measured. */
const SETTLE_MS = 380;
const SETTLE_WAIT_MS = 600;

/**
 * What waits on you, in the chat. Something to allow can be allowed right here with a swipe (and "Expand" opens the full
 * screen: the whole command, and Deny); a question can't be swiped, so it opens the full screen to be answered.
 * `onAllow` rejects when the answer did not go; the bar then comes back fresh, for another try.
 *
 * Once it is decided, the card shrinks into a small one saying how it went (the open card is kept, fading, while it
 * does, so the swipe's check circle doesn't vanish); one that was already decided when the chat loaded is just the small card.
 */
export const PromptRow = memo(function PromptRow({ item, me, onReview, onAllow, onSwiping }: { item: Extract<Item, { kind: "prompt" }>; me: string | null; onReview: () => void; onAllow?: () => Promise<void>; /** Told when the swipe is being dragged: the chat holds still meanwhile. */ onSwiping?: (swiping: boolean) => void }) {
  const colors = useColors();
  const view = promptView(item.toolName, item.input);
  const [tries, setTries] = useState(0);
  const openHeight = useRef(0);
  const [settling, setSettling] = useState<{ from: number } | null>(null);
  const [last, setLast] = useState(item.state);
  const h = useRef(new Animated.Value(0)).current;
  const openOpacity = useRef(new Animated.Value(1)).current;
  const doneOpacity = useRef(new Animated.Value(0)).current;
  const started = useRef(false);
  // It was open and now isn't: close in, from the height it had (when it had been laid out, and motion is wanted).
  if (last !== item.state) {
    setLast(item.state);
    if (last === "open" && openHeight.current > 0 && !skips() && !(item.answer && item.state === "allowed")) {
      // From the very first frame it has the height the open card had.
      h.setValue(openHeight.current);
      setSettling({ from: openHeight.current });
    }
  }

  const finish = () => setSettling(null);
  // The small card's height is known once it has been laid out: then the open one closes in to it.
  const measured = (to: number) => {
    if (!settling || started.current) return;
    started.current = true;
    h.setValue(settling.from);
    Animated.parallel([
      Animated.timing(h, { toValue: to, duration: SETTLE_MS, easing: Easing.out(Easing.cubic), useNativeDriver: false }),
      Animated.timing(openOpacity, { toValue: 0, duration: 200, useNativeDriver: false }),
      Animated.timing(doneOpacity, { toValue: 1, duration: 260, delay: 120, useNativeDriver: false }),
    ]).start(({ finished }) => finished && finish());
  };
  // Never stuck: if the small card is not measured, or the animation is cut off, it ends all the same.
  useEffect(() => {
    if (!settling) {
      started.current = false;
      h.setValue(0);
      openOpacity.setValue(1);
      doneOpacity.setValue(0);
      return;
    }
    const t = setTimeout(finish, SETTLE_WAIT_MS + SETTLE_MS);
    return () => clearTimeout(t);
  }, [settling, h, openOpacity, doneOpacity]);

  const approval = approvalOf(item.toolName, item.input);
  // A file change is drawn in the card, and can only be swiped to allow here when all of it can be read here: a change that is cut
  // short, longer than the card shows, or "everywhere it appears" is opened to be read first.
  const preview = approval ? null : diffPreviewOf(item.toolName, item.input);
  const readHere = !preview || fitsInline(preview);
  const swipe = view.kind === "allow" && !!onAllow && readHere;
  const openCard = (
    <View style={{ backgroundColor: colors.hiSoft, borderColor: colors.hi, borderWidth: 1.5, borderRadius: radius.block, padding: 14, gap: 6 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Tag>{view.tag}</Tag>
        {swipe && (
          <PressScale accessibilityRole="button" accessibilityLabel="Expand" accessibilityHint="Opens the whole decision" onPress={onReview} hitSlop={10} haptic="select" scaleTo={0.92} style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 2 }}>
            <Txt variant="small" tone="cobalt" style={{ fontWeight: "700" }}>
              Expand
            </Txt>
            <Txt variant="small" tone="cobalt" accessibilityElementsHidden style={{ fontWeight: "700" }}>
              ↗
            </Txt>
          </PressScale>
        )}
      </View>
      <Txt variant="heading">{view.title}</Txt>
      {view.detail && (
        <Txt variant={approval || item.toolName === "ExitPlanMode" ? "body" : "mono"} numberOfLines={approval ? 3 : 2}>
          {view.detail}
        </Txt>
      )}
      {preview && <DiffPreviewCard preview={preview} file={null} tone="paper" />}
      {preview && !readHere && (
        <Txt variant="small" tone="ink2" testID="read-first">
          This is more than fits here. Open it to read all of it before you decide.
        </Txt>
      )}
      {swipe ? (
        // Half the card's width, from the middle to the right edge, where the thumb is.
        <View style={{ marginTop: 8, width: "50%", alignSelf: "flex-end" }}>
          {/* A failed answer brings a fresh bar back (the key), not one that looks allowed; and a list cell reused for another prompt starts it afresh. */}
          <SwipeToAllow key={`${item.id}:${tries}`} compact onDrag={onSwiping} label={approval ? "Swipe to approve" : "Swipe to allow"} doneLabel={approval ? "Approved" : "Allowed"} onAllow={() => void onAllow().catch(() => setTries((t) => t + 1))} />
        </View>
      ) : (
        <Button label={preview ? "Review the change" : "Review"} style={{ marginTop: 6 }} onPress={onReview} />
      )}
    </View>
  );

  const status = item.state === "withdrawn" ? "No longer pending" : `${item.state === "allowed" ? (view.kind === "question" ? "Answered" : "Allowed") : view.kind === "question" ? "Declined" : "Denied"} ${answeredBy(item.by, me)}`.trim();
  const doneCard = <DecisionCard key={item.id} title={view.title.replace(/\?$/, "")} status={status} mark={item.state === "allowed" ? "check" : item.state === "denied" ? "cross" : "dash"} details={hasDetails(item) ? <DecisionDetails item={item} /> : undefined} />;

  if (item.state === "open" || settling) {
    const going = !!settling && item.state !== "open";
    return (
      <View style={{ paddingHorizontal: space.lg, paddingTop: 12 }}>
        <Animated.View style={going ? { height: h, overflow: "hidden" } : undefined}>
          <Animated.View
            pointerEvents={going ? "none" : "auto"}
            onLayout={(e) => {
              if (!going) openHeight.current = e.nativeEvent.layout.height;
            }}
            style={going ? { position: "absolute", left: 0, right: 0, top: 0, opacity: openOpacity } : undefined}
          >
            {openCard}
          </Animated.View>
          {going && (
            <Animated.View onLayout={(e) => measured(e.nativeEvent.layout.height)} style={{ position: "absolute", left: 0, right: 0, top: 0, opacity: doneOpacity }}>
              {doneCard}
            </Animated.View>
          )}
        </Animated.View>
      </View>
    );
  }

  // A question this phone answered says with what, as a chip beneath it: the answer itself, not how it was sent.
  if (item.answer && item.state === "allowed") {
    return (
      <View style={{ paddingHorizontal: space.lg, paddingTop: 10, alignItems: "flex-start", gap: 4 }}>
        <Txt variant="small" tone="ink2">
          {view.title.replace(/\?$/, "")}
        </Txt>
        {/* A long answer wraps inside the screen: the chip is never wider than the chat, and its words may shrink to fit beside the check. */}
        <PopIn style={{ maxWidth: "100%" }}>
          <View testID="answer-chip" style={{ backgroundColor: colors.card, borderColor: colors.go, borderWidth: 1.5, borderRadius: radius.inner, paddingHorizontal: 12, paddingVertical: 6, flexDirection: "row", alignItems: "center", gap: 8, maxWidth: "100%" }}>
            <View accessibilityElementsHidden style={{ width: 10, height: 6, marginTop: -2, borderLeftWidth: 2, borderBottomWidth: 2, borderColor: colors.go, transform: [{ rotate: "-45deg" }] }} />
            <Txt variant="small" style={{ fontWeight: "700", flexShrink: 1 }}>
              {item.answer}
            </Txt>
          </View>
        </PopIn>
      </View>
    );
  }
  return (
    <View style={{ paddingHorizontal: space.lg, paddingTop: 10 }}>{doneCard}</View>
  );
});

export const DesktopRow = memo(function DesktopRow({ item }: { item: Extract<Item, { kind: "desktop" }> }) {
  const colors = useColors();
  return (
    <View style={{ paddingHorizontal: space.lg, paddingTop: 12 }}>
      <View style={{ backgroundColor: colors.card, borderColor: colors.rule, borderWidth: 1, borderRadius: radius.inner, padding: 12, gap: 2 }}>
        <Txt variant="small" style={{ fontWeight: "700" }}>
          Answer this on your Mac
        </Txt>
        <Txt variant="small" tone="ink2">
          {item.what}
        </Txt>
      </View>
    </View>
  );
});

/** A turn's end, for one that has nowhere else to say it: how long it took, quietly, or what went wrong, with a way to try again. */
export const TurnRow = memo(function TurnRow({ item, onRetry }: { item: Extract<Item, { kind: "turn" }>; /** Sends the turn's message again: only on the last turn, when it failed. */ onRetry?: () => void }) {
  const line = turnLine(item);
  return (
    <View style={{ paddingHorizontal: space.lg, paddingTop: 8, flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
      <Txt variant="tiny" tone={line.bad ? "stop" : "ink3"} style={{ flexShrink: 1 }}>
        {line.text}
      </Txt>
      {line.bad && onRetry && (
        <PressScale accessibilityRole="button" accessibilityLabel="Try again" accessibilityHint="Sends your last message again" onPress={onRetry} hitSlop={8} haptic="select" scaleTo={0.94}>
          <Txt variant="small" tone="cobalt" style={{ fontWeight: "700" }}>
            Try again
          </Txt>
        </PressScale>
      )}
    </View>
  );
});

/**
 * Which of the message box and the terminal is in view. Both stay mounted, and the keyboard stays up across the change because
 * the box that has it stays in view until the other has taken it: seen on the simulator, a box that had the keyboard and was
 * hidden (collapsed, or only made see-through) the moment the other was focused took the keyboard down with it, and it came
 * back up for the other. So the box coming in is laid over the one going ("incoming") until it says it has the keyboard; then
 * it takes its place and the other is put away. The one put away has no height, can't be touched and isn't read out.
 */
type BoxState = "shown" | "incoming" | "hidden";
const inView = (state: BoxState) => ({
  style: state === "shown" ? undefined : state === "incoming" ? ({ position: "absolute", left: 0, right: 0, bottom: 0 } as const) : ({ height: 0, opacity: 0, overflow: "hidden" } as const),
  pointerEvents: state === "hidden" ? ("none" as const) : ("auto" as const),
  accessibilityElementsHidden: state === "hidden",
  importantForAccessibility: state === "hidden" ? ("no-hide-descendants" as const) : ("auto" as const),
});

/** How long the box going waits for the one coming in to say it has the keyboard, before it is put away anyway (it can't be focused while the terminal runs). */
const HANDOFF_MS = 300;

/**
 * The message box: a capsule with a send button; typing and sending only while connected. With `onRun` a "!" at the start
 * turns it into a terminal, as on the Mac: the "!" goes, a prompt takes its place, and what is typed is a command for the
 * Mac to run. `onRun` says whether it ran (it asks first); the box is only emptied when it did.
 */
export function Composer({ todos = [], onSend, onRun, canAttach, disabled, placeholder = "Reply to Claude", seed, commands = [], draftKey, draftFrom, search, tools, working = false, onStop, glow = null }: { todos?: RemoteTodo[]; /** Claude is in the middle of a turn: Stop is beside Send, and Send queues what is typed. */ working?: boolean; /** The colour the box's edge glows in while the chat works (the title bar's), or none. */ glow?: string | null; /** Stops the turn. */ onStop?: () => void;  /** The chat's search: the box becomes its field. */ search?: BarSearch; /** The box's tools besides Search: its Tools button turns the row under the words into them. */ tools?: BarTool[];  /** A chat's slot: what is typed and not sent is kept for it on this phone, and put back when it is opened again. */ draftKey?: string; /** Another key whose draft this box takes over when it has none of its own (a new chat's starting page, now the chat). */ draftFrom?: string; /** `images`: the pictures attached, when any (then `text` may be empty). */ onSend: (text: string, images?: PickedImage[]) => void; onRun?: (command: string) => Promise<boolean>; /** The Mac takes pictures: a + offers the photo library and the camera. */ canAttach?: boolean; disabled?: boolean; placeholder?: string; /** Words to put in the box (a quote, a message to edit): each new seed once. */ seed?: ComposeSeed; /** What claude offers after a "/": typing one offers the matches. */ commands?: RemoteCommand[] }) {
  const colors = useColors();
  // The box's words are body type: 16 on a phone, 17 on a tablet. The hidden copy measures in the same size.
  const body = useBody();
  // How tall it grows before it scrolls: on a phone 120 points, or five lines of its own type at a larger text size (a fixed 120
  // showed under three lines there); on a tablet up to eight lines, while that is under a fifth of the screen.
  const { height: screenHeight, fontScale } = useWindowDimensions();
  const tablet = useLayout() !== "phone";
  // The type is drawn at the system's text size, so its lines are that much taller than `lineHeight` says.
  const line = (body.lineHeight ?? 22) * fontScale;
  const tallest = Math.round(Math.max(120, 5 * line + 12, tablet ? Math.min(8 * line + 12, screenHeight * 0.18) : 0));
  // Over a list that runs under it, the box has no ground of its own.
  const glass = useGlass();
  const [text, setText] = useState("");
  // The draft kept for this chat is put back once read (never over words typed meanwhile), and kept as it changes.
  const [draftRead, setDraftRead] = useState(!draftKey);
  const latest = useRef(text);
  latest.current = text;
  useEffect(() => {
    if (!draftKey) return;
    let live = true;
    void loadDraft(draftKey).then(async (own) => {
      const carried = !own && draftFrom ? await loadDraft(draftFrom) : "";
      if (!live) return;
      // Taken over: it is this chat's now, and not offered again under the old key.
      if (draftFrom) void saveDraft(draftFrom, "");
      const d = own || carried;
      if (d) setText((t) => (t === "" ? d : t));
      setDraftRead(true);
    });
    return () => {
      live = false;
    };
  }, [draftKey, draftFrom]);
  useEffect(() => {
    if (!draftKey || !draftRead) return;
    const t = setTimeout(() => void saveDraft(draftKey, text), text === "" ? 0 : DRAFT_SAVE_MS);
    return () => clearTimeout(t);
  }, [draftKey, draftRead, text]);
  // Leaving the chat inside that pause still keeps what was typed.
  const read = useRef(draftRead);
  read.current = draftRead;
  useEffect(
    () => () => {
      if (draftKey && read.current) void saveDraft(draftKey, latest.current);
    },
    [draftKey],
  );
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  // Words are being typed in the message box: the search circle beside it makes room.
  const [typing, setTyping] = useState(false);
  /** How tall the box's words are, measured from a hidden copy: iOS doesn't always grow the box for words it didn't type. */
  const [wordsHeight, setWordsHeight] = useState<number | null>(null);
  const termInput = useRef<ComponentRef<typeof TextInput>>(null);
  // Terminal mode: the box starts with "!" (the "!" itself isn't shown), and the Mac can run commands.
  const terminal = !!onRun && isTerminal(text);
  // (A command pasted into the message box with its "!" is made one line here too.)
  const command = commandTyped(commandOf(text));
  const [running, setRunning] = useState(false);
  const wasTerminal = useRef(false);
  const dictation = useDictation(text, setText);
  // The pictures attached and not sent stay with the chat (`draftKey`) while the app runs, as its words do.
  const attach = useAttachments(draftKey);
  // The picker is a screen of its own: it is launched once the sheet that offered it has gone (iOS can't show one over the other).
  const [choosing, setChoosing] = useState(false);
  // The photo being drawn on.
  const [marking, setMarking] = useState<PickedImage | null>(null);
  // Long pastes held above the box, and the one open to read.
  const [pasted, setPasted] = useState<{ id: string; text: string }[]>([]);
  const [readingPaste, setReadingPaste] = useState<string | null>(null);
  const [addingCode, setAddingCode] = useState(false);
  const chosen = useRef<ImageSource | null>(null);
  useEffect(() => {
    if (choosing || !chosen.current) return;
    const source = chosen.current;
    chosen.current = null;
    const t = setTimeout(() => void attach.add(source), 350);
    return () => clearTimeout(t);
  }, [choosing, attach.add]);
  // A "!" that begins the box (typed, or a quote) makes it a terminal, and the microphone has no place in one; nor does
  // a box that can't be used (the Mac went away): its button is gone, so nothing could stop it.
  useEffect(() => {
    if (terminal || disabled) dictation.cancel();
  }, [terminal, disabled, dictation.cancel]);
  // The keyboard stays up across the change: focus moves from the one box to the other while both are in view, and the one
  // that had it is put away once the other says it has it (see `inView`).
  const [holder, setHolder] = useState<"message" | "terminal">(terminal ? "terminal" : "message");
  useEffect(() => {
    if (terminal) termInput.current?.focus();
    else if (wasTerminal.current) input.current?.focus();
    wasTerminal.current = terminal;
    const t = setTimeout(() => setHolder(terminal ? "terminal" : "message"), HANDOFF_MS);
    return () => clearTimeout(t);
  }, [terminal]);
  const termState: BoxState = holder === "terminal" ? "shown" : terminal ? "incoming" : "hidden";
  const messageState: BoxState = holder === "message" ? "shown" : !terminal ? "incoming" : "hidden";
  const run = async () => {
    const typed = command.trim();
    if (!onRun || !typed || running || disabled) return;
    setRunning(true);
    try {
      if (await onRun(typed)) setText("");
    } finally {
      setRunning(false);
    }
  };
  useSeed(seed, (s) => {
    dictation.cancel();
    setText((t) => (s.mode === "append" && t.trim() ? `${t}\n${s.text}` : s.text));
    input.current?.focus();
  });
  const insets = useSafeAreaInsets();
  // (The room under the bar is the same with the keyboard up or down: the chat screen has the library lift the bar by that much
  // less, so nothing changes size at the moment the keyboard starts to come, and the chat above moves once, with the keyboard.)
  const ready = (text.trim().length > 0 || attach.images.length > 0 || pasted.length > 0) && !disabled && !attach.busy;
  const hasWords = text.trim().length > 0 || pasted.length > 0;
  const searching = useSearchOpening(search, () => input.current?.focus());
  const noMatch = !!search && search.query.trim().length >= 2 && search.count === 0;
  // What the + offers besides photos: the chat's search and its tools, as one menu (there is no row of tools to open).
  const menu = [
    // Saffron & Ink's "Add code": code on its own card above the box, sent as a fenced block.
    { label: "Code", symbol: "chevron.left.forwardslash.chevron.right" as SfName, onPress: () => setAddingCode(true) },
    ...(search ? [{ label: "Search this chat", symbol: "magnifyingglass" as SfName, onPress: searching.open }] : []),
    ...(tools ?? []).map((t) => ({ label: t.label, symbol: TOOL_SYMBOL[t.icon], disabled: t.disabled, onPress: t.onPress })),
  ];
  const problem = dictation.problem ?? attach.problem;
  // Sends what is typed (and the pictures attached), and empties the box.
  const submit = () => {
    dictation.cancel();
    // What was pasted goes first, then what was typed round it.
    onSend([...pasted.map((p) => p.text.trim()), text.trim()].filter(Boolean).join("\n\n"), attach.images.length > 0 ? attach.images : undefined);
    attach.clear();
    setText("");
    setPasted([]);
  };
  // Return after "1. item" starts "2. ", after "- item" starts "- ".
  const list = useListInput(text, setText);
  const query = slashQuery(text);
  const matches = query === null || commands.length === 0 ? [] : matchCommands(commands, query);
  // On an iPad's keyboard, Return sends (queued while Claude works, as Send does then) and Shift+Return is the new line.
  // Not while a sheet is over the box (the box may still have the keyboard behind it), and a half-typed "/command" is completed to
  // the first match rather than sent.
  useReturnToSend(typing && !choosing && !marking && !addingCode && readingPaste === null, () => {
    const first = matches[0];
    if (first && text.trim() !== `/${first.name}`) {
      setText(`/${first.name} `);
      return;
    }
    if (ready) submit();
  });
  return (
    <View style={{ paddingTop: 8, paddingBottom: barRoom(insets.bottom), backgroundColor: glass ? "transparent" : colors.paper }}>
      <SlashPicker
        matches={matches}
        onPick={(c) => {
          setText(`/${c.name} `);
          input.current?.focus();
        }}
      />
      <View style={{ paddingHorizontal: 12 }}>
      {/* (The two boxes' own frame: the one coming in is laid over the one going, edge to edge.) */}
      <View>
      <View {...inView(termState)}>
        <>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 22, borderWidth: 1, borderColor: term.line, backgroundColor: term.bg, paddingLeft: 16, paddingRight: 6, paddingVertical: 6 }}>
            <Text accessibilityElementsHidden style={{ color: term.bright, fontFamily: fonts.mono, fontSize: 16 }}>
              ›
            </Text>
            <TextInput
              ref={termInput}
              accessibilityLabel="Shell command"
              value={command}
              // The "!" stays in what is kept (it is what says this is a terminal) but is not shown. What is typed or pasted is
              // made the one line the Mac runs: line breaks between pasted lines, no-break spaces, smart punctuation (see
              // commandTyped).
              onChangeText={(v) => setText(`!${commandTyped(v)}`)}
              onKeyPress={(e) => {
                // Backspace in an empty terminal leaves it, taking the "!" away.
                if (e.nativeEvent.key === "Backspace" && command === "") setText("");
              }}
              onSubmitEditing={() => void run()}
              onFocus={() => setHolder("terminal")}
              returnKeyType="go"
              // One line, never multiline: a multiline box on iOS says nothing of a backspace once it is empty, so there was no way
              // out of the terminal (seen on a phone, build 97). A long command scrolls here and is shown whole before it runs.
              blurOnSubmit={false}
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              autoComplete="off"
              keyboardType="ascii-capable"
              placeholder="command"
              placeholderTextColor={term.dim}
              editable={!disabled && !running}
              style={{ flex: 1, minHeight: 36, color: term.hi, fontFamily: fonts.mono, fontSize: 15, paddingVertical: 8 }}
            />
            <PressScale
              accessibilityRole="button"
              accessibilityLabel="Run"
              accessibilityState={{ disabled: !command.trim() || running || !!disabled }}
              disabled={!command.trim() || running || !!disabled}
              onPress={() => void run()}
              style={{ minHeight: 36, paddingHorizontal: 16, borderRadius: radius.pill, backgroundColor: command.trim() && !running && !disabled ? term.bright : term.field, justifyContent: "center" }}
            >
              <Text style={{ color: command.trim() && !running && !disabled ? term.bg : term.dim, fontFamily: fonts.mono, fontSize: 13, fontWeight: "700" }}>{running ? "…" : "Run"}</Text>
            </PressScale>
          </View>
          <Txt variant="tiny" tone="ink3" style={{ marginTop: 6, marginLeft: 8, fontFamily: fonts.mono }}>
            Runs on your Mac, outside Claude · backspace to leave
          </Txt>
        </>
      </View>
      <View {...inView(messageState)}>
      <>
      {problem && (
        <View accessibilityRole="alert" style={{ flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 6, marginHorizontal: 8 }}>
          <Txt variant="tiny" tone="stop" style={{ flex: 1 }}>
            {problem.words}
          </Txt>
          {problem.settings && (
            <PressScale accessibilityRole="button" accessibilityLabel="Open Settings" onPress={() => void Linking.openSettings()} hitSlop={8} haptic="select" scaleTo={0.94}>
              <Txt variant="small" tone="cobalt" style={{ fontWeight: "700" }}>
                Open Settings
              </Txt>
            </PressScale>
          )}
          <PressScale
            accessibilityRole="button"
            accessibilityLabel="Dismiss"
            onPress={() => {
              dictation.dismiss();
              attach.dismiss();
            }}
            hitSlop={8}
            haptic="none"
            scaleTo={0.9}
          >
            <Txt variant="small" tone="ink3">
              ×
            </Txt>
          </PressScale>
        </View>
      )}
      {searching.active && noMatch && (
        <Txt variant="tiny" tone="ink2" style={{ marginBottom: 6, marginHorizontal: 8 }}>
          Nothing says that in the messages loaded here. Earlier turns are loaded from the top of the chat.
        </Txt>
      )}
      <PlanCard key={draftKey} todos={todos} />
      <View>
      <Glass testID="chat-box" lift={0.12} fill={COMPOSER_FILL} style={{ borderRadius: BOX_RADIUS, padding: 6 }}>
        {searching.active && search && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 10, minHeight: barButton }}>
            <Magnifier />
            <SearchContents search={search} input={searching.input} onFocused={searching.onFocused} onCancel={searching.cancel} />
          </View>
        )}
        {/* The message box stays while searching, out of sight, so what was typed and the keyboard hand-over survive. */}
        <View style={{ display: searching.active ? "none" : "flex" }}>
        {pasted.length > 0 && <PastedCards items={pasted} onOpen={(id) => setReadingPaste(pasted.find((p) => p.id === id)?.text ?? null)} onRemove={(id) => setPasted((p) => p.filter((x) => x.id !== id))} />}
        {attach.images.length > 0 && <Thumbnails images={attach.images} onRemove={attach.remove} onMarkUp={setMarking} />}
        {/* One row, as the Claude app has its box: the + (photos, search, tools), the words, the microphone and Send. */}
        <View testID="chat-box-tools" style={{ flexDirection: "row", alignItems: "flex-end", gap: 4 }}>
          {(canAttach || menu.length > 0) && (
            <PlusButton
              busy={attach.busy}
              full={attach.full}
              canAttach={!!canAttach}
              items={menu}
              onPress={() => setChoosing(true)}
              // The picker is a screen of its own, so it waits for the menu to have gone.
              onPick={(source) => setTimeout(() => void attach.add(source), 350)}
            />
          )}
          <View style={{ flex: 1 }}>
            {/* The hidden copy, at the field's width and in its type: dictation writes words in without typing, and the box grows by this. */}
            <Text
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              pointerEvents="none"
              onLayout={(e) => setWordsHeight(e.nativeEvent.layout.height)}
              style={{ position: "absolute", left: 0, right: 0, opacity: 0, fontSize: FIELD.fontSize, lineHeight: FIELD.lineHeight, paddingHorizontal: 8, paddingTop: 7, paddingBottom: 7 }}
            >
              {/* A last empty line counts, as it does in the box. */}
              {text.endsWith("\n") || !text ? `${text} ` : text}
            </Text>
            <TextInput
              ref={input}
              accessibilityLabel="Message"
              value={text}
              {...list}
              // Typing by hand takes over from the microphone.
              onChangeText={(v) => {
                dictation.edited();
                // A long paste is taken out of the box and held above it (the box keeps what was typed).
                const out = pastedPart(text, v);
                if (out) {
                  setPasted((p) => [...p, { id: `p${Date.now()}${p.length}`, text: out.pasted }]);
                  list.onChangeText(out.rest);
                  return;
                }
                list.onChangeText(v);
              }}
              onFocus={() => {
                setTyping(true);
                setHolder("message");
              }}
              onBlur={() => setTyping(false)}
              placeholder={dictation.listening ? (dictation.ready ? "Listening…" : "Getting ready…") : placeholder}
              placeholderTextColor={colors.ink3}
              multiline
              editable={!disabled}
              style={{ maxHeight: tallest, minHeight: barButton, height: wordsHeight === null ? undefined : Math.min(tallest, Math.max(barButton, wordsHeight)), fontSize: FIELD.fontSize, lineHeight: FIELD.lineHeight, color: colors.ink, paddingHorizontal: 8, paddingTop: 7, paddingBottom: 7 }}
            />
          </View>
          {/* Once there are words, the box is for sending them: the microphone (unless it is listening) and Stop step aside. */}
          {dictation.available && !disabled && (!hasWords || dictation.listening) && <MicButton listening={dictation.listening} ready={dictation.ready} onPress={() => (dictation.listening ? dictation.stop() : void dictation.start())} />}
          {/* While Claude works Stop is beside Send, and Send queues. */}
          {working && onStop && !hasWords && <StopButton onPress={onStop} />}
          <SendButton ready={ready} queues={working} onPress={submit} />
        </View>
        </View>
      </Glass>
      {/* While the chat works, the box's edge glows like the title bar's, in the same colour. */}
      {glow && <WorkGlow color={glow} radius={BOX_RADIUS} />}
      </View>
      {readingPaste !== null && <PastedSheet text={readingPaste} onClose={() => setReadingPaste(null)} />}
      {addingCode && <AddCodeSheet onAdd={(block) => setPasted((p) => [...p, { id: `c${Date.now()}${p.length}`, text: block }])} onClose={() => setAddingCode(false)} />}
      {marking &&<MarkupSheet image={marking} onDone={(marked) => attach.replace(marking.id, marked)} onClose={() => setMarking(null)} />}
      {choosing && (
        <AttachSheet
          onClose={() => setChoosing(false)}
          onPick={(source) => {
            chosen.current = source;
          }}
        />
      )}
      </>
      </View>
      </View>
      </View>
    </View>
  );
}

/** The message box's corners: a capsule, as the Claude app's. */
export const BOX_RADIUS = 28;

/** The words typed in the box. */
export const FIELD = { fontSize: 17, lineHeight: 22 };

/** The pictures of the tools in the + menu, from the system's own set. */
export type SfName = NonNullable<ComponentProps<typeof MenuButton>["systemImage"]>;
const TOOL_SYMBOL: Record<BarTool["icon"], SfName> = { compact: "arrow.down.right.and.arrow.up.left", clear: "trash", todos: "checklist", rename: "pencil", cruise: "sparkles", copy: "doc.on.doc", more: "ellipsis" };

/**
 * Stop, while Claude works: a square on a dark circle, beside Send (a square, no words: the label is for a screen reader).
 * It pops in.
 */
function StopButton({ onPress }: { onPress: () => void }) {
  const colors = useColors();
  const accent = useAccent();
  const on = onAccent(colors, accent);
  return (
    // Room between it and Send, so a thumb going for one doesn't land on the other.
    <PopIn style={{ marginRight: 10 }}>
      <PressScale accessibilityRole="button" accessibilityLabel="Stop" accessibilityHint="Stops what Claude is doing" onPress={onPress} haptic="light" scaleTo={0.88} style={{ width: barButton, height: barButton, borderRadius: barButton / 2, backgroundColor: accent, borderWidth: StyleSheet.hairlineWidth * 2, borderColor: "#ffffff59", alignItems: "center", justifyContent: "center" }}>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: 12, height: 12, borderRadius: 2.5, backgroundColor: on }} />
      </PressScale>
    </PopIn>
  );
}


/** What is written on the accent: the highlighter's dark where the accent is the highlighter (Saffron & Ink), white on any other. */
export const onAccent = (colors: { hi: string; onHi: string; white: string }, accent: string) => (accent === colors.hi ? colors.onHi : colors.white);

/**
 * The send button: grey until there is something to send, then it takes its colour with a little spring; pressing it
 * sends the arrow up and out, and a fresh one rises into place.
 */
export function SendButton({ ready, queues = false, onPress, label = "Send" }: { ready: boolean; /** Claude is working: what is sent waits for the turn to end. */ queues?: boolean; onPress: () => void; /** What a screen reader calls it (a new chat's is "Start the chat"). */ label?: string }) {
  const colors = useColors();
  const accent = useAccent();
  const tint = useRef(new Animated.Value(ready ? 1 : 0)).current;
  const spring = useRef(new Animated.Value(1)).current;
  const fly = useRef(new Animated.Value(0)).current;
  const first = useRef(true);
  useEffect(() => {
    if (skips()) tint.setValue(ready ? 1 : 0);
    else Animated.timing(tint, { toValue: ready ? 1 : 0, duration: 180, useNativeDriver: false }).start();
    // Becoming ready is a small event: the button pops.
    if (!first.current && ready) {
      spring.setValue(0.8);
      bounce(spring, 1, { bounciness: 18 });
    }
    first.current = false;
  }, [ready, tint, spring]);
  const send = () => {
    buzz("light");
    if (!skips()) {
      Animated.sequence([
        Animated.timing(fly, { toValue: 1, duration: 130, useNativeDriver: true }),
        Animated.timing(fly, { toValue: -1, duration: 0, useNativeDriver: true }),
        Animated.timing(fly, { toValue: 0, duration: 200, useNativeDriver: true }),
      ]).start();
    }
    onPress();
  };
  return (
    <Animated.View style={{ transform: [{ scale: spring }] }}>
      <PressScale accessibilityRole="button" accessibilityLabel={label} accessibilityHint={queues ? "Sends it once Claude has finished" : undefined} accessibilityState={{ disabled: !ready }} disabled={!ready} onPress={send} haptic="none" scaleTo={0.88} style={{ width: barButton, height: barButton, borderRadius: barButton / 2, overflow: "hidden" }}>
        <Animated.View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: tint.interpolate({ inputRange: [0, 1], outputRange: [`${colors.ink}1F`, accent] }) }}>
          <Animated.View style={{ opacity: fly.interpolate({ inputRange: [-1, 0, 1], outputRange: [0, 1, 0] }), transform: [{ translateY: fly.interpolate({ inputRange: [-1, 0, 1], outputRange: [22, 0, -22] }) }] }}>
            {/* The arrow reads on the soft disc while there is nothing to send, and on the ink one once there is. */}
            <Txt variant="heading" style={{ color: ready ? onAccent(colors, accent) : colors.ink3 }}>
              ↑
            </Txt>
          </Animated.View>
        </Animated.View>
      </PressScale>
    </Animated.View>
  );
}

/**
 * The microphone button, beside Send: a drawn microphone; while it listens it is red with a stop square and a halo that
 * breathes (not for someone who has asked for less motion).
 */
/** The microphone: a stop square once it is on, grey while it gets ready and red, breathing, once it hears. */
export function MicButton({ listening, ready, onPress }: { listening: boolean; ready: boolean; onPress: () => void }) {
  const colors = useColors();
  const breath = useRef(new Animated.Value(0)).current;
  const hearing = listening && ready;
  useEffect(() => {
    if (!hearing || skips()) {
      breath.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(breath, { toValue: 1, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(breath, { toValue: 0, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [hearing, breath]);
  const ink = colors.ink2;
  return (
    <PressScale accessibilityRole="button" accessibilityLabel={listening ? "Stop dictating" : "Dictate"} accessibilityHint={listening && !ready ? "Getting ready to listen" : undefined} accessibilityState={{ selected: listening, busy: listening && !ready }} onPress={onPress} haptic="light" scaleTo={0.88} style={{ width: barButton, height: barButton, alignItems: "center", justifyContent: "center" }}>
      {hearing && <Animated.View pointerEvents="none" style={{ position: "absolute", width: barButton, height: barButton, borderRadius: barButton / 2, backgroundColor: colors.stop, opacity: breath.interpolate({ inputRange: [0, 1], outputRange: [0.12, 0.32] }) }} />}
      <View style={{ width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: listening ? (ready ? colors.stop : colors.ink3) : "transparent" }}>
        {listening ? (
          <View accessibilityElementsHidden style={{ width: 11, height: 11, borderRadius: 3, backgroundColor: colors.white }} />
        ) : (
          <View accessibilityElementsHidden style={{ alignItems: "center" }}>
            <View style={{ width: 9, height: 14, borderRadius: 5, borderWidth: 2, borderColor: ink }} />
            <View style={{ width: 15, height: 8, marginTop: -6, borderBottomLeftRadius: 8, borderBottomRightRadius: 8, borderWidth: 2, borderTopWidth: 0, borderColor: ink }} />
            <View style={{ width: 2, height: 3, backgroundColor: ink }} />
          </View>
        )}
      </View>
    </PressScale>
  );
}

/**
 * The + beside the message box: it offers pictures to attach, and is dimmed while one is being fetched or when no more fit.
 * On iOS it is the system's own menu, opening from the + with a symbol for each source, as Messages has it; elsewhere it
 * opens the sheet (`onPress`).
 */
export function PlusButton({ busy, full, canAttach, items, onPress, onPick }: { busy: boolean; full: boolean; canAttach: boolean; /** What else the menu offers: the chat's search and tools. */ items: { label: string; symbol: SfName; disabled?: boolean; onPress: () => void }[]; onPress: () => void; /** A source picked from the iOS menu. */ onPick: (source: ImageSource) => void }) {
  const colors = useColors();
  const off = busy || full;
  // A soft circle, as the Claude app draws it, in the box's own ink.
  const disc = { width: barButton, height: barButton, borderRadius: barButton / 2, backgroundColor: `${colors.ink}1F` };
  if (Platform.OS === "ios")
    return (
      <View style={disc}>
        {/* A SwiftUI host keeps out of the safe area, the keyboard's included, by default: with the keyboard up it moved the +
            up inside its own frame, over the words (seen on an iPhone). It is a button in a row, so it ignores all of it. */}
        <Host ignoreSafeArea="all" alignment="center" style={{ width: barButton, height: barButton }}>
          <Menu modifiers={[accessibilityLabel("Attach and tools")]} label={<SwiftImage systemName="plus" size={18} color={colors.ink} />}>
            {canAttach && <MenuButton label="Photo Library" systemImage="photo.on.rectangle" modifiers={off ? [disabledMod(true)] : []} onPress={() => onPick("library")} />}
            {canAttach && <MenuButton label="Take Photo" systemImage="camera" modifiers={off ? [disabledMod(true)] : []} onPress={() => onPick("camera")} />}
            {items.map((it) => (
              <MenuButton key={it.label} label={it.label} systemImage={it.symbol} modifiers={it.disabled ? [disabledMod(true)] : []} onPress={it.onPress} />
            ))}
          </Menu>
        </Host>
      </View>
    );
  return (
    <PressScale
      accessibilityRole="button"
      accessibilityLabel="Attach photos"
      accessibilityHint={full ? `A message holds ${MAX_IMAGES} photos at most` : undefined}
      accessibilityState={{ disabled: off, busy }}
      disabled={off}
      onPress={onPress}
      haptic="light"
      scaleTo={0.88}
      opacity={off ? 0.4 : 1}
      style={[disc, { alignItems: "center", justifyContent: "center" }]}
    >
      <View accessibilityElementsHidden style={{ position: "absolute", width: 14, height: 2, borderRadius: 1, backgroundColor: colors.ink }} />
      <View accessibilityElementsHidden style={{ position: "absolute", width: 2, height: 14, borderRadius: 1, backgroundColor: colors.ink }} />
    </PressScale>
  );
}

/**
 * The pictures attached so far, in the message box over its words, as Messages has them: a tap on one opens it to draw on,
 * and the small × in its corner takes it off. The × is a light mark on the picture, not a dark button hanging off it.
 */
export function Thumbnails({ images, onRemove, onMarkUp }: { images: PickedImage[]; onRemove: (id: string) => void; /** Opens the photo to draw on. */ onMarkUp: (image: PickedImage) => void }) {
  const colors = useColors();
  return (
    <ScrollView horizontal accessibilityLabel="Attached photos" showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8, paddingHorizontal: 6, paddingTop: 6, paddingBottom: 10 }} style={{ flexGrow: 0 }}>
      {images.map((image, i) => (
        <View key={image.id} style={{ width: THUMB, height: THUMB }}>
          <PressScale accessibilityRole="button" accessibilityLabel={`Mark up photo ${i + 1}`} accessibilityHint="Draw on it before it is sent" onPress={() => onMarkUp(image)} haptic="select" scaleTo={0.95} reach={false}>
            <Image accessibilityLabel={`Photo ${i + 1}`} source={{ uri: image.uri }} style={{ width: THUMB, height: THUMB, borderRadius: 12, backgroundColor: colors.rule, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.rule }} />
          </PressScale>
          <PressScale accessibilityRole="button" accessibilityLabel={`Remove photo ${i + 1}`} onPress={() => onRemove(image.id)} hitSlop={12} haptic="light" scaleTo={0.85} reach={false} style={{ position: "absolute", top: 4, right: 4, width: 20, height: 20, borderRadius: 10, backgroundColor: "rgba(0,0,0,0.5)", alignItems: "center", justifyContent: "center" }}>
            <View accessibilityElementsHidden style={{ position: "absolute", width: 9, height: 1.5, borderRadius: 1, backgroundColor: "#ffffff", transform: [{ rotate: "45deg" }] }} />
            <View accessibilityElementsHidden style={{ position: "absolute", width: 9, height: 1.5, borderRadius: 1, backgroundColor: "#ffffff", transform: [{ rotate: "-45deg" }] }} />
          </PressScale>
        </View>
      ))}
    </ScrollView>
  );
}

/** A picture's side in the message box. */
const THUMB = 60;
/** A sent picture's side in your message. */
const SENT_W = 96;
/** A photo you sent, as tall as the Claude app shows it: portrait, over the words. */
const SENT_H = 128;

/** Where to get the pictures from. Choosing closes the sheet; the Composer then opens the picker (see its `choosing`). */
function AttachSheet({ onClose, onPick }: { onClose: () => void; onPick: (source: ImageSource) => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  return (
    <Sheet onClose={onClose}>
      {(close) => (
        <View style={{ padding: space.lg, paddingBottom: insets.bottom + space.lg, gap: 10 }}>
          <Txt variant="heading">Add photos</Txt>
          <Txt variant="small" tone="ink2">
            They go to Claude with your message, up to {MAX_IMAGES}.
          </Txt>
          <Button
            label="Photo library"
            onPress={() => {
              onPick("library");
              close();
            }}
          />
          <Button
            label="Take a photo"
            onPress={() => {
              onPick("camera");
              close();
            }}
          />
        </View>
      )}
    </Sheet>
  );
}

/** A file's diff, as a sheet: pick one of the files an edit chip stands for, and read its lines. */
export function DiffSheet({ files, load, onClose }: { files: string[]; load: (path: string) => Promise<string>; onClose: () => void }) {
  const [path, setPath] = useState(files[0]);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const insets = useSafeAreaInsets();
  useEffect(() => {
    let live = true;
    setText(null);
    setError(null);
    load(path).then(
      (t) => live && setText(t),
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
  }, [path, load]);
  return (
    <Sheet onClose={onClose} wide>
      {(close, scroll) => (
        <View style={{ flexShrink: 1, paddingBottom: insets.bottom + 8 }}>
          <SheetBar title="What changed" close={{ label: "Close", onPress: close }} />
          <View style={{ paddingHorizontal: space.lg, paddingTop: 4, paddingBottom: space.lg, gap: 8 }}>
            {files.length > 1 && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                {files.map((f) => (
                  <Chip key={f} tone={f === path ? "ok" : "plain"} onPress={() => setPath(f)}>
                    {f.split("/").pop() ?? f}
                  </Chip>
                ))}
              </ScrollView>
            )}
            <Txt variant="small" tone="ink2" numberOfLines={1} ellipsizeMode="head">
              {path}
            </Txt>
          </View>
          <ScrollView ref={scroll} style={{ flexShrink: 1 }}>
            {text === null && !error && (
              <View style={{ paddingHorizontal: space.lg }}>
                <DiffSkeleton />
              </View>
            )}
            {error && (
              <Txt tone="stop" style={{ paddingHorizontal: space.lg }}>
                {error}
              </Txt>
            )}
            {text !== null && <DiffView path={path} text={text} />}
          </ScrollView>
        </View>
      )}
    </Sheet>
  );
}
