import { Children, Fragment, useRef, useState, type ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { HStack, Host, Image, Menu, Button as MenuButton, Section as MenuSection, Slider, Spacer, Text as SwiftText } from "@expo/ui/swift-ui";
import { accessibilityLabel, disabled as off, font, foregroundStyle, lineLimit, padding } from "@expo/ui/swift-ui/modifiers";
import type { SFSymbol } from "sf-symbols-typescript";
import { Txt } from "./components";
import { PressScale } from "./motion";
import { Dots } from "./skeleton";
import { depth, radius, useColors } from "./theme";
import { Chevron } from "./Chevron";
import { SheetBar } from "./Sheet";

/**
 * The settings sheets' one look, as iOS's own Settings: a small grey label over a card of rows, each row a coloured square with
 * a symbol in it, its name, and its value or control at the right; a hairline between rows that starts after the square.
 * A choice is a native menu over its row (a list of rows on Android), a scale a slider. Nothing expands, so a sheet sized to
 * what is in it never jumps.
 */

/** How tall a row is, and how wide its square: the hairline between rows starts past the square. */
const ROW = 46;
const TILE = 28;
const PAD = 12;
/** A plain row's side margin and height, as the Settings board draws them. */
const PLAIN_PAD = 14;
const PLAIN_ROW = 48;

/**
 * A row's mark: the setting's symbol in quiet ink, with no coloured square behind it (the Claude app's settings have none: the
 * colours made every row shout). On iOS an SF Symbol (a letter or sign elsewhere). Hidden from VoiceOver: the row's name says it.
 */
export function Tile({ symbol, glyph, size = TILE }: { symbol: SFSymbol; glyph: string; /** Kept so each setting's look still says its colour; it is not drawn. */ tint?: string; size?: number }) {
  const colors = useColors();
  const icon = Math.round(size * 0.68);
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      {Platform.OS === "ios" ? (
        <Host style={{ width: icon + 4, height: icon + 4 }} alignment="center">
          <Image systemName={symbol} size={icon} color={colors.ink2} />
        </Host>
      ) : (
        <Txt variant="small" tone="ink2" style={{ fontWeight: "600" }}>
          {glyph}
        </Txt>
      )}
    </View>
  );
}

/** A label over a card of rows, with a line under it when there is something to say. */
export function SettingsSection({ label, footer, plain = false, children }: { label?: string; footer?: string | null; /** Rows with no squares (the Settings board's): the hairline starts at their words. */ plain?: boolean; children: ReactNode }) {
  const colors = useColors();
  const rows = Children.toArray(children).filter(Boolean);
  if (rows.length === 0) return null;
  return (
    <View style={{ gap: plain ? 14 : 6 }}>
      {!!label && (
        <Txt variant="eyebrow" tone="ink2" accessibilityRole="header" style={plain ? { marginLeft: 4 } : { marginLeft: 6, marginTop: 14 }}>
          {label}
        </Txt>
      )}
      {/* Saffron & Ink (and the other dark looks): a raised group on the sheet, no edge; a light look keeps its card's edge. */}
      {/* Lifted off the sheet (the shadow on a wrapper: the group itself clips its rows to its corners). */}
      <View style={[{ backgroundColor: colors.isDark ? colors.raised : colors.card, borderRadius: 18 }, depth(colors.isDark), colors.isDark ? null : { borderWidth: 1, borderColor: colors.rule }]}>
        <View style={{ borderRadius: 18, overflow: "hidden" }}>
          {rows.map((row, i) => (
            <Fragment key={i}>
              {i > 0 && <View style={{ height: colors.isDark ? StyleSheet.hairlineWidth : 1, marginLeft: plain ? PLAIN_PAD : PAD + TILE + 11, backgroundColor: colors.isDark ? (plain ? colors.rule : colors.shapeStrong) : colors.rule }} />}
              {row}
            </Fragment>
          ))}
        </View>
      </View>
      {!!footer && (
        <Txt variant="tiny" tone="ink3" style={{ marginHorizontal: 6 }}>
          {footer}
        </Txt>
      )}
    </View>
  );
}

export interface Look {
  symbol: SFSymbol;
  glyph: string;
  tint: string;
}

/**
 * A row: its square, its name (and a line under it), and at the right its value with a chevron (a row that opens something),
 * or what `right` gives (a switch). Pressable when `onPress` is given.
 */
export function SettingsRow({ look, title, detail, value, right, onPress, chevron = !!onPress, tone = "ink", accessibilityHint }: { look?: Look; title: string; detail?: string | null; value?: string | null; right?: ReactNode; onPress?: () => void; chevron?: boolean; tone?: "ink" | "stop"; accessibilityHint?: string }) {
  const body = (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 11, minHeight: look ? ROW : PLAIN_ROW, paddingHorizontal: look ? PAD : PLAIN_PAD, paddingVertical: look || detail ? 8 : 0 }}>
      {/* Beside a name with a line under it, the square stays by the name, at the top. */}
      {look && <View style={detail ? { alignSelf: "flex-start" } : undefined}><Tile {...look} /></View>}
      <View style={{ flex: 1, gap: 1, paddingTop: detail ? 3 : 0 }}>
        <Txt variant="body" tone={tone} style={[tone === "stop" ? { fontWeight: "600" } : null, look ? null : { fontSize: 17, lineHeight: 22 }]}>
          {title}
        </Txt>
        {!!detail && (
          <Txt variant="tiny" tone="ink3">
            {detail}
          </Txt>
        )}
      </View>
      {!!value && (
        <Txt variant="body" tone={look ? "ink3" : "ink2"} numberOfLines={1} style={[{ flexShrink: 1, maxWidth: "55%" }, look ? null : { fontSize: 17, lineHeight: 22 }]}>
          {value}
        </Txt>
      )}
      {right}
      {chevron && <Chevron open={false} size={7} />}
    </View>
  );
  if (!onPress) return body;
  return (
    <PressScale accessibilityRole="button" accessibilityLabel={value ? `${title}, ${value}` : title} accessibilityHint={accessibilityHint} onPress={onPress} haptic="select" scaleTo={0.99}>
      {body}
    </PressScale>
  );
}

export interface Choice {
  value: string;
  label: string;
  /** What it does, said under the row while it is the one chosen (and to VoiceOver). */
  hint?: string;
  /** Why it can't be chosen now: the choice is shown, but off. */
  off?: string | null;
}

/** What is said under a choice's row: why one is off (unless the sheet says it already, `quiet`), or what the chosen one does. */
export function noteOf(choices: Choice[], selected: string, quiet?: string | null): string | null {
  return choices.find((c) => c.off && c.off !== quiet)?.off ?? choices.find((c) => c.value === selected)?.hint ?? null;
}

/**
 * A setting on a scale of a few steps (effort): its row, with the step at the right, and iOS's own slider under it, which
 * snaps to the steps. The step is sent once the thumb is let go (at once for VoiceOver, which moves it a step at a time).
 * Android has no such slider here: a menu instead.
 */
export function SliderRow({ look, title, choices, selected, onPick, disabled = false }: { look: Look; title: string; choices: Choice[]; selected: string; onPick: (value: string) => void; disabled?: boolean }) {
  const at = Math.max(0, choices.findIndex((c) => c.value === selected));
  // Where the thumb is while it is held, so the step at the right follows it.
  const [held, setHeld] = useState<number | null>(null);
  const editing = useRef(false);
  const last = useRef(at);
  if (Platform.OS !== "ios" || choices.length < 2) return <MenuRow look={look} title={title} value={choices[at]?.label ?? ""} choices={choices} selected={selected} onPick={onPick} disabled={disabled} />;
  const shown = choices[held ?? at];
  const send = (i: number) => {
    setHeld(null);
    if (choices[i] && i !== at) onPick(choices[i].value);
  };
  return (
    <View style={{ paddingHorizontal: PAD, paddingTop: 10, paddingBottom: 2 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 11 }}>
        <Tile {...look} />
        <Txt variant="body" style={{ flex: 1 }}>
          {title}
        </Txt>
        <Txt variant="body" tone="ink3">
          {shown?.label}
        </Txt>
      </View>
      <Host style={{ marginLeft: TILE + 11, height: 30 }}>
        <Slider
          value={held ?? at}
          min={0}
          max={choices.length - 1}
          step={1}
          modifiers={[accessibilityLabel(title), ...(disabled ? [off(true)] : [])]}
          onEditingChanged={(on) => {
            editing.current = on;
            if (!on) send(last.current);
          }}
          onValueChange={(v) => {
            const i = Math.round(v);
            last.current = i;
            if (editing.current) setHeld(i);
            else send(i);
          }}
        />
      </Host>
    </View>
  );
}

/** A titled group of choices at the end of a MenuRow's menu, with its own tick and what picking one does. */
export interface MenuSectionOf {
  title: string;
  choices: Choice[];
  selected: string;
  onPick: (value: string) => void;
  /** Its choices can't be picked now (one is being switched to). */
  disabled?: boolean;
}

/**
 * A setting picked from a list: its row, with the value at the right, and the list as iOS's own menu over the row (a press
 * anywhere on the row opens it, with a tick by the one chosen). Choices past `shown` go in a menu of their own at the end
 * ("Older models"). `section`: more choices of another kind after them, under a title of their own and with their own tick (the
 * presets after the models). Android has no such menu: the row opens the list under it.
 */
export function MenuRow({ look, title, value, detail, choices, selected, onPick, shown, moreLabel = "More", disabled = false, section }: { look?: Look; title: string; value: string; detail?: string | null; choices: Choice[]; selected: string; onPick: (value: string) => void; shown?: number; moreLabel?: string; disabled?: boolean; section?: MenuSectionOf }) {
  const INDENT = look ? PAD + TILE + 11 : PLAIN_PAD;
  const colors = useColors();
  const [open, setOpen] = useState(false);
  const first = shown === undefined ? choices : choices.filter((c, i) => i < shown || c.value === selected);
  const rest = shown === undefined ? [] : choices.filter((c, i) => i >= shown && c.value !== selected);
  const item = (c: Choice) => <MenuButton key={c.value} label={c.label} systemImage={c.value === selected ? "checkmark" : undefined} onPress={() => c.value !== selected && onPick(c.value)} modifiers={c.off || disabled ? [off(true)] : undefined} />;
  const sectionItem = (s: MenuSectionOf) => (c: Choice) => <MenuButton key={`section-${c.value}`} label={c.label} systemImage={c.value === s.selected ? "checkmark" : undefined} onPress={() => c.value !== s.selected && s.onPick(c.value)} modifiers={c.off || disabled || s.disabled ? [off(true)] : undefined} />;
  if (Platform.OS === "ios") {
    return (
      <View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 11, minHeight: look ? ROW : PLAIN_ROW, paddingLeft: look ? PAD : PLAIN_PAD }}>
        {look && <Tile {...look} />}
        <Host style={{ flex: 1, height: look ? ROW : PLAIN_ROW }} alignment="leading">
          <Menu
            modifiers={[accessibilityLabel(`${title}, ${value}`), ...(disabled ? [off(true)] : [])]}
            label={
              <HStack spacing={8} modifiers={[padding({ trailing: look ? PAD : PLAIN_PAD })]}>
                <SwiftText modifiers={[font({ size: look ? 15 : 17 }), foregroundStyle(colors.ink)]}>{title}</SwiftText>
                <Spacer />
                <SwiftText modifiers={[font({ size: look ? 15 : 17 }), foregroundStyle(look ? colors.ink3 : colors.ink2), lineLimit(1)]}>{value}</SwiftText>
                {/* A menu's mark, on every menu row (plain ones too), so a row that opens choices looks like one. */}
                <Image systemName="chevron.up.chevron.down" size={11} color={colors.ink3} />
              </HStack>
            }
          >
            {first.map(item)}
            {rest.length > 0 && <MenuSection>{[<Menu key="more" label={moreLabel}>{rest.map(item)}</Menu>]}</MenuSection>}
            {section && section.choices.length > 0 && <MenuSection title={section.title}>{section.choices.map(sectionItem(section))}</MenuSection>}
          </Menu>
        </Host>
      </View>
      {!!detail && (
        <Txt variant="tiny" tone="ink3" style={{ paddingLeft: INDENT, paddingRight: PAD, paddingBottom: 9, marginTop: -6 }}>
          {detail}
        </Txt>
      )}
      </View>
    );
  }
  return (
    <View>
      <PressScale accessibilityRole="button" accessibilityLabel={`${title}, ${value}`} accessibilityState={{ expanded: open, disabled }} disabled={disabled} onPress={() => setOpen(!open)} haptic="select" scaleTo={0.99}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 11, minHeight: look ? ROW : PLAIN_ROW, paddingHorizontal: look ? PAD : PLAIN_PAD }}>
          {look && <Tile {...look} />}
          <Txt variant="body" style={{ flex: 1 }}>
            {title}
          </Txt>
          <Txt variant="body" tone="ink3" numberOfLines={1} style={{ flexShrink: 1, maxWidth: "55%" }}>
            {value}
          </Txt>
        </View>
      </PressScale>
      {open &&
        [...first, ...rest].map((c) => (
          <PressScale key={c.value} accessibilityRole="radio" accessibilityLabel={c.label} accessibilityState={{ checked: c.value === selected, disabled: !!c.off }} disabled={!!c.off} opacity={c.off ? 0.45 : 1} onPress={() => { setOpen(false); if (c.value !== selected) onPick(c.value); }} style={{ paddingVertical: 10, paddingLeft: INDENT, paddingRight: PAD, flexDirection: "row" }}>
            <Txt variant="body" style={{ flex: 1 }}>
              {c.label}
            </Txt>
            {c.value === selected && <Txt variant="body" tone="cobalt">✓</Txt>}
          </PressScale>
        ))}
      {open && section && section.choices.length > 0 && (
        <>
          <Txt variant="tiny" tone="ink3" accessibilityRole="header" style={{ paddingTop: 8, paddingLeft: INDENT, paddingRight: PAD, fontWeight: "600" }}>
            {section.title}
          </Txt>
          {section.choices.map((c) => {
            const offNow = !!c.off || !!section.disabled;
            return (
              <PressScale key={`section-${c.value}`} accessibilityRole="radio" accessibilityLabel={c.label} accessibilityState={{ checked: c.value === section.selected, disabled: offNow }} disabled={offNow} opacity={offNow ? 0.45 : 1} onPress={() => { setOpen(false); if (c.value !== section.selected) section.onPick(c.value); }} style={{ paddingVertical: 10, paddingLeft: INDENT, paddingRight: PAD, flexDirection: "row" }}>
                <Txt variant="body" style={{ flex: 1 }}>
                  {c.label}
                </Txt>
                {c.value === section.selected && <Txt variant="body" tone="cobalt">✓</Txt>}
              </PressScale>
            );
          })}
        </>
      )}
      {!!detail && (
        <Txt variant="tiny" tone="ink3" style={{ paddingLeft: INDENT, paddingBottom: 8 }}>
          {detail}
        </Txt>
      )}
    </View>
  );
}

/** A row held for a setting that is still being asked of the Mac, so the sheet doesn't grow when it comes. */
export function PendingRow({ look, title }: { look: Look; title: string }) {
  return (
    <View accessibilityLabel={`${title}, loading`} accessible style={{ flexDirection: "row", alignItems: "center", gap: 11, minHeight: ROW, paddingHorizontal: PAD }}>
      <Tile {...look} />
      <Txt variant="body" tone="ink3" style={{ flex: 1 }}>
        {title}
      </Txt>
      <Dots />
    </View>
  );
}

/** What can't be undone, in red, on its own card at the bottom, with a line under it. */
export function DangerButton({ label, onPress, footer }: { label: string; onPress: () => void; footer?: string }) {
  const colors = useColors();
  return (
    <View style={{ gap: 6, marginTop: 14 }}>
      <PressScale accessibilityRole="button" accessibilityLabel={label} onPress={onPress} haptic="select" scaleTo={0.98} style={{ minHeight: ROW, borderRadius: radius.inner, backgroundColor: colors.wash, alignItems: "center", justifyContent: "center" }}>
        <Txt variant="body" tone="stop" style={{ fontWeight: "600" }}>
          {label}
        </Txt>
      </PressScale>
      {!!footer && (
        <Txt variant="tiny" tone="ink3" style={{ marginHorizontal: 6 }}>
          {footer}
        </Txt>
      )}
    </View>
  );
}

/** A settings sheet's bar: its title, and Close in glass (see SheetBar). */
export function SheetHeader({ title, onDone }: { title?: string; onDone: () => void }) {
  return <SheetBar title={title} close={{ label: "Close", onPress: onDone }} />;
}

/** The usual squares: each setting's colour and symbol, so the same setting looks the same in every sheet. */
export const LOOKS = {
  permissions: { symbol: "hand.raised.fill", glyph: "✋", tint: "#1f9d55" },
  workflow: { symbol: "list.bullet.rectangle", glyph: "≡", tint: "#2f5bff" },
  provider: { symbol: "sparkles", glyph: "✳", tint: "#d4693f" },
  model: { symbol: "cpu", glyph: "◆", tint: "#7c4fd0" },
  effort: { symbol: "gauge.with.dots.needle.67percent", glyph: "↯", tint: "#1f8a8a" },
  preset: { symbol: "slider.horizontal.3", glyph: "⚙", tint: "#5b6472" },
  show: { symbol: "rectangle.split.3x1", glyph: "▤", tint: "#c8501f" },
  todos: { symbol: "checklist", glyph: "✓", tint: "#2f5bff" },
  storage: { symbol: "internaldrive", glyph: "▦", tint: "#5b6472" },
  pair: { symbol: "qrcode", glyph: "⧉", tint: "#1f8a8a" },
  lock: { symbol: "faceid", glyph: "☺", tint: "#1f9d55" },
  voice: { symbol: "waveform", glyph: "♪", tint: "#7c4fd0" },
  theme: { symbol: "paintpalette.fill", glyph: "◐", tint: "#d14d7a" },
  whatsNew: { symbol: "sparkles", glyph: "✦", tint: "#d4693f" },
  support: { symbol: "heart.fill", glyph: "♥", tint: "#d14d7a" },
  badge: { symbol: "app.badge", glyph: "●", tint: "#d93b3b" },
  questions: { symbol: "questionmark.bubble.fill", glyph: "?", tint: "#c98a00" },
} satisfies Record<string, Look>;
