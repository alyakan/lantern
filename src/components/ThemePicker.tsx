import type { CSSProperties } from "react";
import { DARK_SHADES, PALETTES, THEMES, type DarkShade, type PaletteId, type Picks, type ThemeId } from "../lib/themes";

/** A theme's colours as a small swatch: the ground with the surface, ink and clay on it. Both of them (Follow macOS) is half light, half dark. */
function Swatch({ picks }: { picks: Picks | [Picks, Picks] }) {
  const both = Array.isArray(picks);
  const style: CSSProperties = both ? { background: `linear-gradient(90deg, ${picks[0].bg} 50%, ${picks[1].bg} 50%)`, borderColor: picks[0].line } : { background: picks.bg, borderColor: picks.line };
  return (
    <span className="theme-swatch" style={style} aria-hidden="true">
      {!both && (
        <>
          <i style={{ background: picks.panel }} />
          <i style={{ background: picks.text }} />
          <i style={{ background: picks.accent }} />
        </>
      )}
    </span>
  );
}

interface Props {
  /** Whose colours the swatches show. */
  palette?: PaletteId;
  theme: ThemeId;
  onTheme: (theme: ThemeId) => void;
}

/** Settings' Theme: Follow macOS, Light or Dark, each with its swatch; the picked one is lit. */
export function ThemePicker({ palette = "paper", theme, onTheme }: Props) {
  const { light, dark } = PALETTES.find((p) => p.id === palette)!;
  return (
    <fieldset className="general-choices">
      <legend>Theme</legend>
      <div className="general-choice-row">
        {THEMES.map(({ id, label, scheme }) => (
          <label key={id} className="general-choice">
            <input type="radio" name="theme" checked={theme === id} onChange={() => onTheme(id)} />
            <Swatch picks={scheme ? { light, dark }[scheme] : [light, dark]} />
            <span>{label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Whose colours Lantern wears, in light and in dark: its own, or the Claude app's. */
export function PalettePicker({ palette, onPalette }: { palette: PaletteId; onPalette: (palette: PaletteId) => void }) {
  return (
    <fieldset className="general-choices">
      <legend>Colors</legend>
      <div className="general-choice-row">
        {PALETTES.map(({ id, label, light }) => (
          <label key={id} className="general-choice">
            <input type="radio" name="palette" checked={palette === id} onChange={() => onPalette(id)} />
            <Swatch picks={light} />
            <span>{label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Which dark Lantern wears whenever it is dark, by its theme or by macOS: the page changes as you pick. */
export function DarkShadePicker({ shade, onShade }: { shade: DarkShade; onShade: (shade: DarkShade) => void }) {
  return (
    <fieldset className="general-choices">
      <legend>Dark theme</legend>
      <div className="general-choice-row">
        {DARK_SHADES.map(({ id, label, picks }) => (
          <label key={id} className="general-choice">
            <input type="radio" name="dark-shade" checked={shade === id} onChange={() => onShade(id)} />
            <Swatch picks={picks} />
            <span>{label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
