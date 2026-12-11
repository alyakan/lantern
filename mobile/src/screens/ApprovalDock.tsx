import { useRef, useState, type ComponentRef } from "react";
import { TextInput, View } from "react-native";
import type { Item } from "../sync/reducer";
import { Chevron } from "../ui/Chevron";
import { Eyebrow, Txt } from "../ui/components";
import { buzz, FadeSlideIn, PressScale } from "../ui/motion";
import { radius, useBody, useColors } from "../ui/theme";
import { diffPreviewOf, fitsInline } from "../view/diffPreview";
import { approvalOf, promptView } from "../view/prompts";
import { Choice } from "./DecideScreen";
import { DiffPreviewCard } from "./DiffPreviewCard";
import { DockShell } from "./QuestionDock";

/** The tools whose asking never docks: a plan, and an approval Claude asks for by name, are read in the chat (as on the Mac). */
const STAYS_IN_CHAT = ["ExitPlanMode"];

/**
 * Whether a waiting prompt is asked where the message box is (as the Mac docks it): a question, and a tool Claude wants to run
 * whose whole input can be read in the dock. A plan, an approval asked for by name, and a change too long to read there stay in
 * the chat as cards, with their own way to the whole of it.
 */
export function docksInPlaceOfBox(item: Extract<Item, { kind: "prompt" }>): boolean {
  if (item.state !== "open") return false;
  if (item.toolName === "AskUserQuestion") return true;
  if (STAYS_IN_CHAT.includes(item.toolName) || approvalOf(item.toolName, item.input)) return false;
  if (promptView(item.toolName, item.input).kind !== "allow") return false;
  const preview = diffPreviewOf(item.toolName, item.input);
  return !preview || fitsInline(preview);
}

/** What was pressed, kept in view (lit, the other dimmed) until the dock goes: a choice stays visible, never acted on in a blink. */
type Sent = { how: "allow" | "deny"; note: string | null } | null;

/**
 * A tool Claude wants to run, asked where the chat's message box was, as the Mac asks it: what it is, the command (or the
 * change) in a dark well, Deny and Allow side by side with Allow in saffron, and "Reply instead", which denies it with your words
 * for Claude. What was pressed stays lit while the answer goes; the chat then takes the dock away and gives the box back.
 * `onAnswer` rejects when the answer did not go: the dock then takes presses again. `onDetails` opens the whole decision.
 */
export function ApprovalDock({ item, onAnswer, onDetails }: { item: Extract<Item, { kind: "prompt" }>; onAnswer: (allow: boolean, note: string | null) => Promise<void>; onDetails: () => void }) {
  const colors = useColors();
  const body = useBody();
  const view = promptView(item.toolName, item.input);
  const preview = diffPreviewOf(item.toolName, item.input);
  const [small, setSmall] = useState(false);
  const [replying, setReplying] = useState(false);
  const [note, setNote] = useState("");
  const [sent, setSent] = useState<Sent>(null);
  const field = useRef<ComponentRef<typeof TextInput>>(null);
  const answer = (how: "allow" | "deny", said: string | null = null) => {
    if (sent) return;
    setSent({ how, note: said });
    onAnswer(how === "allow", said).then(
      () => buzz(how === "allow" ? "success" : "warning"),
      () => {
        buzz("warning");
        setSent(null);
      },
    );
  };
  const words = note.trim();
  const busy = !!sent;
  return (
    <DockShell small={small} onSmall={setSmall} testID="approval-dock" asking="Needs your OK" what={view.title} minimizeLabel="Minimize the approval" hint="Shows the approval again">
      <View style={{ gap: 14 }}>
        <View style={{ gap: 4 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Eyebrow color={colors.hi}>{view.tag === "Run a command" ? "Claude wants to run" : "Needs your OK"}</Eyebrow>
            <PressScale accessibilityRole="button" accessibilityLabel="Details" accessibilityHint="Opens the whole decision" onPress={onDetails} haptic="select" scaleTo={0.94} style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 28 }}>
              <Txt variant="small" tone="ink2" style={{ fontSize: 15, lineHeight: 20, fontWeight: "600" }}>
                Details
              </Txt>
              <Chevron open={false} color={colors.ink2} size={7} />
            </PressScale>
          </View>
          <Txt variant="heading" accessibilityRole="header" numberOfLines={2} style={{ fontSize: 20, lineHeight: 26, fontWeight: "700" }}>
            {view.title}
          </Txt>
        </View>
        {preview ? (
          <DiffPreviewCard preview={preview} file={null} />
        ) : view.detail ? (
          <View accessibilityLabel={view.tag === "Run a command" ? "Command" : "Details"} style={{ backgroundColor: colors.isDark ? "#000000" : colors.paper, borderRadius: radius.inner, paddingHorizontal: 14, paddingVertical: 12 }}>
            <Txt variant="mono" selectable numberOfLines={5} style={{ fontSize: 14, lineHeight: 20 }}>
              {view.tag === "Run a command" ? `$ ${view.detail}` : view.detail}
            </Txt>
          </View>
        ) : null}
        {replying && !sent && (
          <FadeSlideIn from={8} ms={260}>
            <TextInput
              ref={field}
              accessibilityLabel="Your reply to Claude"
              value={note}
              onChangeText={setNote}
              multiline
              autoFocus
              placeholder="Tell Claude what to do instead"
              placeholderTextColor={colors.ink3}
              style={{ borderRadius: radius.block, borderWidth: 1.5, borderColor: words ? colors.hi : "transparent", backgroundColor: colors.isDark ? colors.raised : colors.paper, color: colors.ink, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 12, minHeight: 48, maxHeight: 120, fontSize: body.fontSize }}
            />
          </FadeSlideIn>
        )}
        {replying && !sent ? (
          <View style={{ flexDirection: "row", gap: 12 }}>
            <Choice label="Back" disabled={false} onPress={() => setReplying(false)} />
            <Choice label="Send" strong disabled={!words} onPress={() => answer("deny", words)} />
          </View>
        ) : (
          <View style={{ flexDirection: "row", gap: 12 }}>
            <Choice label={sent?.how === "deny" ? (sent.note ? "Replied" : "Denied") : "Deny"} disabled={busy} chosen={sent?.how === "deny"} onPress={() => answer("deny")} />
            <Choice label={sent?.how === "allow" ? "Allowed" : "Allow"} strong disabled={busy} chosen={sent?.how === "allow"} onPress={() => answer("allow")} />
          </View>
        )}
        {!replying && (
          <PressScale accessibilityRole="button" accessibilityLabel="Reply instead" accessibilityHint="Denies it, with your words for Claude" disabled={busy} opacity={busy ? 0.35 : 1} onPress={() => setReplying(true)} haptic="select" scaleTo={0.97} style={{ alignSelf: "center", minHeight: 36, justifyContent: "center", paddingHorizontal: 8 }}>
            <Txt variant="body" tone="ink2" style={{ fontSize: 15, lineHeight: 20, fontWeight: "600" }}>
              Reply instead
            </Txt>
          </PressScale>
        )}
      </View>
    </DockShell>
  );
}
