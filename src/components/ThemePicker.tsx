import type { CSSProperties } from "react";
import { DARK_PICKS, DARK_SHADES, LIGHT_PICKS, THEMES, type DarkShade, type Picks, type ThemeId } from "../lib/themes";

/** A theme's colours as a small swatch: the ground with the surface, ink and saffron on it. "Follow macOS" is half light, half dark. */
function Swatch({ picks }: { picks: Picks | null }) {
  const style: CSSProperties = picks
    ? { background: picks.bg, borderColor: picks.line }
    : { background: `linear-gradient(90deg, ${LIGHT_PICKS.bg} 50%, ${DARK_PICKS.bg} 50%)`, borderColor: LIGHT_PICKS.line };
  return (
    <span className="theme-swatch" style={style} aria-hidden="true">
      {picks && (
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
  theme: ThemeId;
  onTheme: (theme: ThemeId) => void;
}

/** Settings' Theme: Follow macOS, Light or Dark, each with its swatch; the picked one is lit. */
export function ThemePicker({ theme, onTheme }: Props) {
  return (
    <fieldset className="general-choices">
      <legend>Theme</legend>
      <div className="general-choice-row">
        {THEMES.map(({ id, label, picks }) => (
          <label key={id} className="general-choice">
            <input type="radio" name="theme" checked={theme === id} onChange={() => onTheme(id)} />
            <Swatch picks={picks} />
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
