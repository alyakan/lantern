import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button, Txt } from "../ui/components";
import { Sheet } from "../ui/Sheet";
import { space, useColors } from "../ui/theme";

export interface ChatActionsProps {
  title: string;
  project: string;
  pinned: boolean;
  /** Idle chats can be marked read or unread; the rest say what they are doing already. */
  unread: boolean | null;
  /** Closing needs a Mac that can; null when it cannot. */
  onClose: (() => void) | null;
  /** What Close says ("Close chat…", "Close agent…"). */
  closeLabel?: string;
  /** Pinning, for a chat that is a row of its own (not a team's agent, which is listed under its Lead); null when it isn't. */
  onTogglePin: (() => void) | null;
  onToggleUnread: (() => void) | null;
  onDismiss: () => void;
}

/** What can be done with a chat held down on Home: pin it to the top, mark it read or unread, close it. A swipe down, or a tap
 * outside, puts it away (a menu has no Cancel button of its own). */
export function ChatActionsSheet({ title, project, pinned, unread, onClose, closeLabel = "Close chat…", onTogglePin, onToggleUnread, onDismiss }: ChatActionsProps) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  return (
    <Sheet onClose={onDismiss}>
      {(close) => (
        <View style={[{ padding: space.xl, paddingBottom: Math.max(insets.bottom, 16) + 8, gap: 8 }]}>
          <Txt variant="heading" numberOfLines={1} accessibilityRole="header">
            {title}
          </Txt>
          {!!project && (
            <Txt variant="small" tone="ink2" numberOfLines={1} style={{ marginBottom: 6 }}>
              {project}
            </Txt>
          )}
          {onTogglePin && (
            <Button
              label={pinned ? "Unpin from the top" : "Pin to the top"}
              kind="ghost"
              onPress={() => {
                onTogglePin();
                close();
              }}
            />
          )}
          {onToggleUnread && unread !== null && (
            <Button
              label={unread ? "Mark as read" : "Mark as unread"}
              kind="ghost"
              onPress={() => {
                onToggleUnread();
                close();
              }}
            />
          )}
          {onClose && (
            <Button
              label={closeLabel}
              kind="ghost"
              style={{ borderColor: colors.stop }}
              onPress={() => {
                // The question comes in once this sheet has gone: one sheet at a time.
                close();
                setTimeout(onClose, 250);
              }}
            />
          )}
        </View>
      )}
    </Sheet>
  );
}
