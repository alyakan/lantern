import { useEffect, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { RemoteAgreed } from "../protocol/generated/RemoteAgreed";
import type { RemoteCloseCheck } from "../protocol/generated/RemoteCloseCheck";
import { useController } from "../shell/hooks";
import { Button, Txt } from "../ui/components";
import { Dots } from "../ui/skeleton";
import { Sheet } from "../ui/Sheet";
import { space, useColors } from "../ui/theme";
import { agreedOf, teamCloseQuestion, type TeamKind } from "../view/teamClose";

/**
 * Closing a chat, asked first: it closes on the Mac too (as closing it in the window's sidebar does), and its conversation
 * stays in History there. `why` is a reason it can't be closed now (Claude is busy): the question is replaced by it.
 *
 * A team's chat (`team`) is closed as the Mac's sidebar closes it: the Mac is asked first what that would throw away (an agent's
 * uncommitted files and unmerged commits; for a Lead, all its agents'), the question says so, and saying yes agrees to lose exactly
 * that (`onConfirm` gets it). The Mac measures again and refuses more than was agreed.
 */
export function CloseChatSheet({ slot, title, why, team = null, onConfirm, onClose }: { slot?: string; title: string; why: string | null; team?: TeamKind | null; onConfirm: (agreed?: Record<string, RemoteAgreed>) => Promise<void>; onClose: () => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { sync } = useController();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [check, setCheck] = useState<RemoteCloseCheck | null>(null);
  const asking = !!team && !why && !!slot;
  useEffect(() => {
    if (!asking) return;
    let current = true;
    sync.closeCheck(slot!).then(
      (c) => current && setCheck(c),
      (e: Error) => current && setError(e.message),
    );
    return () => {
      current = false;
    };
  }, [asking, slot, sync]);
  const question = team && check ? teamCloseQuestion(team, title, check) : null;
  // A team's question waits for what the Mac says would be lost; nothing can be closed before it is known.
  const ready = !team || !!check;
  return (
    <Sheet onClose={onClose}>
      {(close) => (
        <View style={[{ padding: space.xl, paddingBottom: Math.max(insets.bottom, 16) + 8, gap: 10 }]}>
          <Txt variant="title" accessibilityRole="header">
            {question?.heading ?? (team === "agent" ? "Close this agent?" : team === "lead" ? "Close this team?" : "Close this chat?")}
          </Txt>
          {why ? (
            <Txt variant="body" tone="ink2">
              {why}
            </Txt>
          ) : team && !check ? (
            !error && (
              <View accessibilityLabel="Checking what closing it would lose" accessibilityRole="progressbar" accessible style={{ paddingVertical: 8 }}>
                <Dots />
              </View>
            )
          ) : (
            <Txt variant="body" tone="ink2">
              {question?.body ?? `“${title}” closes on your Mac too. Its conversation stays in History there.`}
            </Txt>
          )}
          {question?.lost && (
            <Txt variant="body" tone="stop" style={{ fontWeight: "600" }}>
              {question.lost}
            </Txt>
          )}
          {error && (
            <Txt variant="small" tone="stop" accessibilityRole="alert">
              {error}
            </Txt>
          )}
          {!why && ready && (
            <Button
              label={busy ? "Closing…" : (question?.yes ?? "Close chat")}
              disabled={busy}
              style={{ backgroundColor: colors.stop }}
              onPress={() => {
                setBusy(true);
                setError(null);
                onConfirm(check ? agreedOf(check) : undefined).then(close, (e: Error) => {
                  setError(e.message);
                  setBusy(false);
                });
              }}
            />
          )}
          <Button label={why ? "OK" : "Keep it"} kind="ghost" link={!why} disabled={busy} onPress={close} />
        </View>
      )}
    </Sheet>
  );
}
