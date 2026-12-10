import { memo, useMemo, useState } from "react";
import { Linking, useWindowDimensions } from "react-native";
import { LanternText } from "../../modules/lantern-text";
import { FILE_LINK, type TextParagraph } from "../view/nativeText";

/** Native text is on this build: iOS with the module in it. */
export const nativeTextAvailable = (): boolean => LanternText !== null;

/** How tall a paragraph will about be before the view has said: its characters at about half a size each, in lines of the window's width. */
export function guessHeight(paragraphs: TextParagraph[], width: number): number {
  const room = Math.max(120, width - 32);
  return paragraphs.reduce((sum, p) => {
    const chars = p.runs.reduce((n, r) => n + r.text.length, 0);
    const lines = Math.max(1, Math.ceil((chars * p.size * 0.48) / (room - p.hanging)));
    return sum + p.spacingBefore + lines * (p.lineHeight || p.size * 1.3);
  }, 0);
}

/**
 * Words drawn by the system's own text view (modules/lantern-text): holding them selects, the selection's handles pick any
 * part across paragraphs, and its menu has Copy, Look Up, Translate and Share, with Quote when `onQuote` is given. A link to a
 * file opens its change (`onFile`); any other link opens in the browser.
 */
export const NativeProse = memo(function NativeProse({ paragraphs, linkColor, onFile, onQuote }: { paragraphs: TextParagraph[]; linkColor: string; onFile?: (path: string) => void; onQuote?: (text: string) => void }) {
  const { width } = useWindowDimensions();
  const guess = useMemo(() => guessHeight(paragraphs, width), [paragraphs, width]);
  const [height, setHeight] = useState<number | null>(null);
  if (!LanternText) return null;
  return (
    <LanternText
      paragraphs={paragraphs}
      linkColor={linkColor}
      quotable={!!onQuote}
      style={{ height: height ?? guess }}
      onHeight={(e) => setHeight(e.nativeEvent.height)}
      onQuote={onQuote && ((e) => onQuote(e.nativeEvent.text))}
      onLink={(e) => {
        const url = e.nativeEvent.url;
        if (url.startsWith(FILE_LINK)) onFile?.(decodeURIComponent(url.slice(FILE_LINK.length)));
        else void Linking.openURL(url).catch(() => {});
      }}
    />
  );
});
