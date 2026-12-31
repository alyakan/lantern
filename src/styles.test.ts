import { PEEK_SLIDE_MS } from "./lib/peek";
import { describe, expect, it } from "vitest";
import { contrast, isDark, mix, parseHex } from "./lib/color";
import { syntaxFor } from "./lib/monacoTheme";
import { PROJECT_COLORS } from "./lib/projectColors";
import { CLAUDE_DARK_PICKS, CLAUDE_LIGHT_PICKS, DEEP_PICKS, NEUTRAL_DARK_PICKS, NEUTRAL_LIGHT_PICKS, THEMES, type Picks } from "./lib/themes";
// @ts-expect-error type error without @types/node package
import { readFileSync } from "node:fs";

// Read from disk: Vitest hands CSS imports to tests as empty strings.
const css: string = readFileSync("src/styles.css", "utf8");
const tauriConf = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));

// The window turns text selection off; these are the selectors that turn it back on.
const selectable = css
  .split("}")
  .filter((rule) => /user-select:\s*text/.test(rule))
  .flatMap((rule) => rule.split("{")[0].split(","))
  .map((s) => s.trim());

describe("the History menu", () => {
  it("doesn't let a long list of past sessions squeeze the open chats", () => {
    const rule = css.match(/\.history-menu \.open-chats-list \{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toMatch(/flex:\s*none/);
    expect(rule).toMatch(/max-height:/);
  });

  it("scrolls every project's chats inside the popover, so no row is drawn past its solid box over the chat", () => {
    const rule = css.match(/^\.history-groups \{([^}]*)\}/m)?.[1] ?? "";
    expect(rule).toMatch(/min-height:\s*0/);
    expect(rule).toMatch(/overflow-y:\s*auto/);
  });
});

describe("the message box", () => {
  it("keeps its textarea's corners square, so the rounding every other textarea has doesn't clip the typed text", () => {
    // A line is 18–23px tall and --radius-md is 10px: rounded, the textarea cuts the tail of a first "p" (WebKit clips to it).
    expect(css).toMatch(/textarea[^{]*\{[^}]*border-radius: var\(--radius-md\)/);
    expect(css.match(/^\.composer textarea \{([^}]*)\}/m)?.[1] ?? "").toMatch(/border-radius:\s*0;/);
  });
});

describe("the sidebar's card", () => {
  const rule = (sel: string) => css.split("\n").find((l) => l.startsWith(`${sel} {`)) ?? "";

  it("floats --edge in from the window, rounded, with a hairline, on its own surface", () => {
    expect(rule(".sidebar-slot")).toMatch(/padding: var\(--edge\) 0 var\(--edge\) var\(--edge\)/);
    expect(rule(".sb-card")).toMatch(/background: var\(--side\); border: 1px solid var\(--line\); border-radius: var\(--radius-float\)/);
  });

  it("leaves by its margin alone, so it slides out whole and the chat glides into the room", () => {
    expect(rule(".sidebar-slot")).toMatch(/transition: margin-left var\(--side-slide\);/);
    expect(rule(".sidebar-slot.away")).toMatch(/margin-left: calc\(-1 \* var\(--out\)\)/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.sidebar-slot, [^{]*\{ transition: none; \}/);
  });

  it("peeks by the same distance it is away by, as layout and not a transform, so the card stands still when it is pinned", () => {
    expect(rule(".sidebar-slot.peek > .sidebar")).toMatch(/left: var\(--out\)/);
    expect(rule(".sidebar-slot > .sidebar")).toMatch(/transition: left var\(--side-slide\)/);
    expect(rule(".sidebar-slot.away > .sidebar")).toMatch(new RegExp(`left ${PEEK_SLIDE_MS / 1000}s`));
    expect(css).not.toMatch(/\.sidebar-(slot|peek)[^{]*\{[^}]*(transform|animation):/);
  });

  it("leaves its button a bare icon, whether the card is there or not", () => {
    expect(css).not.toContain(".sidebar-toggle.on");
    expect(rule("button.icon.sidebar-toggle")).not.toMatch(/background/);
  });

  it("has nothing left of the minimized rail", () => {
    expect(css).not.toMatch(/\.sb-(rail|panel|open|chip|initials|mark|corner-close)\b/);
  });
});

describe("the title bar's inbox", () => {
  it("has a rule for the button its badge sits on, its menu, its rows and the web cards", () => {
    expect(css).toMatch(/^\.inbox-toggle \{ position: relative;/m);
    for (const cls of [".inbox-menu", ".inbox-row", ".inbox-text", ".inbox-need", ".inbox-actions", ".web-project", ".web-link"]) expect(css, cls).toContain(`\n${cls} {`);
  });
});

describe("the sidebar (Paper & Clay)", () => {
  const rules = css.split("\n").filter((l) => /^[^{]*\.sb-[\w-]/.test(l.split("{")[0]));

  it("shows a project's colour in its icon alone, never behind words or in a row", () => {
    expect(rules.filter((l) => l.includes("var(--pc")).map((l) => l.split(" {")[0])).toEqual([".sb-only.on .sb-icon", ".sb-swatch"]);
  });

  it("lays every row out alike: 32 high, one icon column, regular words", () => {
    const rule = (sel: string) => css.split("\n").find((l) => l.startsWith(`${sel} {`)) ?? "";
    for (const sel of [".sb-nav", ".sb-row"]) expect(rule(sel), sel).toMatch(/height: 32px; padding: 0 8px;.*font-size: calc\(14px \* var\(--font-scale\)\); font-weight: 400/);
    expect(rule(".sb-header-toggle, .sb-resolved")).toMatch(/height: 32px; padding: 0 8px;.*color: var\(--muted-text\); font-size: calc\(13px/);
    // A project's name is a heading over them: heavier and darker, with a line over it.
    expect(rule(".sb-header-toggle")).toMatch(/color: var\(--text\); font-weight: 600/);
    expect(rule(".sb-group .sb-row:not(.current)")).toMatch(/color: var\(--text-2\)/);
    expect(rule(".sb-section + .sb-section::before")).toMatch(/height: 1px; background: var\(--line\)/);
    expect(rule(".sb-icon")).toMatch(/width: 20px; height: 20px/);
  });

  it("stands the window's top row on one line: the lights, the button, the head and the title bar", () => {
    const rule = (sel: string) => css.split("\n").find((l) => l.startsWith(`${sel} {`)) ?? "";
    const middle = Number(/--row-y: (\d+)px/.exec(rule(".app"))![1]);
    // A traffic light's middle is 2px above the y it is given.
    expect(tauriConf.app.windows[0].trafficLightPosition.y - 2).toBe(middle);
    expect(rule(".sidebar-toggle")).toMatch(/top: calc\(var\(--row-y\) - 14px\).*height: 28px/);
    expect(rule(".topbar")).toMatch(/height: calc\(var\(--row-y\) \+ 24px\);.*padding: calc\(var\(--row-y\) - 24px\) 10px 0/);
    // The card's inset, its border, the head's own room and half the switch.
    expect(rule(".sb-head")).toMatch(/height: 36px; padding-top: 8px/);
    expect(8 + 1 + 8 + 28 / 2).toBe(middle);
  });

  it("fades the list out at both ends, so no row is ever cut", () => {
    expect(css).toMatch(/^\.sb-scroll::before \{ top: 0; background: linear-gradient\(var\(--side\) 30%, transparent\)/m);
    expect(css).toMatch(/^\.sb-scroll::after \{ bottom: 0; background: linear-gradient\(transparent, var\(--side\) 70%\)/m);
  });

  it("gives the open chat and the view showing a plain fill", () => {
    const rule = (sel: string) => css.split("\n").find((l) => l.startsWith(`${sel} {`)) ?? "";
    expect(rule(".sb-row.current, .sb-item:hover .sb-row.current, .sb-item.menu-open .sb-row.current")).toMatch(/\{ background: var\(--fill-hover\); \}/);
    expect(rule('.sb-views button[aria-pressed="true"], .sb-views button[aria-pressed="true"]:hover:not(:disabled)')).toMatch(/background: var\(--seg-thumb\); color: var\(--text\)/);
    // A row's mark: a filled dot when it needs you, green when it finished unread, a quiet ring while it works.
    expect(rule(".sb-sign:is(.waiting, .unread)::before")).toMatch(/background: var\(--attn\)/);
    expect(rule(".sb-sign.unread::before")).toMatch(/background: var\(--unread\)/);
    expect(rule(".sb-sign.running::before")).not.toMatch(/--(attn|working|accent)/);
  });
});

describe("the chat and panes (Paper & Clay)", () => {
  // The last rule for a selector wins, as in the browser.
  const last = (sel: string) => css.split("\n").filter((l) => l.startsWith(`${sel} {`)).pop() ?? "";

  it("sets Claude's words in the serif, at 16.5 with room between the lines, and yours in the sans at 15", () => {
    expect(css).toMatch(/--serif: ui-serif, "New York"/);
    expect(css).toMatch(/--reply-font: var\(--serif\);/);
    expect(last(".msg.assistant")).toMatch(/font-family: var\(--reply-font\);.*line-height: 1\.62/);
    expect(last(".turn-head .msg.user")).toMatch(/font-size: calc\(15px/);
    expect(last(".msg.assistant")).toMatch(/font-size: calc\(16\.5px \* var\(--font-scale\)\)/);
  });

  it("puts the chat and the pane on the ground, split by a hairline, not as cards", () => {
    expect(last(".chat-pane")).toMatch(/box-shadow: none; background: var\(--bg\)/);
    expect(last(".review")).toMatch(/box-shadow: none; border-left: 1px solid var\(--line\)/);
  });

  it("gives a sheet's open tab a plain fill, and draws a docked approval as a white card like the message box", () => {
    expect(last(".pane-tabs-track button.active, .pane-tabs-track button.active:hover")).toMatch(/background: var\(--bg-active\); color: var\(--text\)/);
    for (const card of [".permission.permission-dock", ".question-card.question-dock"]) expect(last(card), card).toMatch(/border: 1px solid var\(--line-strong\);.*background: var\(--field\); box-shadow: var\(--box-shadow-focus\)/);
    expect(last(".permission-eyebrow")).toMatch(/color: var\(--text\)/);
  });
});

describe("threads in the chat and in their pane (Paper & Clay)", () => {
  const last = (sel: string) => css.split("\n").filter((l) => l.startsWith(`${sel} {`)).pop() ?? "";

  it("draws the chat's cards as soft panels, with no edge and no white", () => {
    for (const card of [".report-card", ".ask", ".threads-suggested", ".update-group.is-needs"]) {
      expect(last(card), card).toMatch(/background: var\(--panel\)/);
      expect(last(card), card).not.toMatch(/border: |box-shadow|--field/);
    }
  });

  it("draws the pane as one list with no cards, lines or rules, and clay only in the marks", () => {
    expect(last(".tp-row")).not.toMatch(/background|border/);
    expect(css.split("\n").filter((l) => /^\.tp-row[^{]*::before/.test(l))).toEqual([]);
    expect(last(".tp-ring.needs .fill")).toMatch(/fill: var\(--attn\)/);
  });

  it("underlines the pane's open tab, with no fill", () => {
    expect(last(".pane-tabs > .pane-tabs-track button.active, .pane-tabs > .pane-tabs-track button.active:hover, .pane-tabs > .pane-tabs-track button:hover:not(.active)")).toMatch(/background: none/);
    expect(last(".pane-tabs > .pane-tabs-track button.active::after")).toMatch(/height: 2px;.*background: var\(--text\)/);
  });

  it("writes each action as words: clay for an answer, dark for a merge", () => {
    expect(last("button.ask-action")).toMatch(/background: none; color: var\(--accent-ink\)/);
    expect(last(".asks:is(.merge, .failed) button.ask-action")).toMatch(/color: var\(--text-2\)/);
    expect(last(".tp-title > .tp-primary")).toMatch(/background: none; color: var\(--text-2\)/);
    expect(last(".tp-row.waiting .tp-title > .tp-primary")).toMatch(/color: var\(--accent-ink\)/);
  });
});

describe("Settings and the sheets (Paper & Clay)", () => {
  const last = (sel: string) => css.split("\n").filter((l) => l.startsWith(`${sel} {`)).pop() ?? "";

  it("gives the page you're on a plain fill, and draws every checkbox on a Settings page as a switch", () => {
    expect(last(".mode-guide.settings .mode-guide-tab.active, .mode-guide.settings .mode-guide-tab.active:hover:not(:disabled)")).toMatch(/background: var\(--bg-active\); color: var\(--text\)/);
    expect(css).toContain('.settings-page input[type="checkbox"]:not(.dash-switch):checked {');
    expect(css).toMatch(/\.settings-page input\[type="checkbox"\]:not\(\.dash-switch\):checked \{ background: var\(--accent\); \}/);
  });

  it("puts a section's rows on one surface card, split by hairlines", () => {
    expect(last(".settings-page .general-section > :not(.general-title)")).toMatch(/background: var\(--field\)/);
    expect(last(".settings-page .general-section > :not(.general-title) + :not(.general-title)")).toMatch(/border-top: 1px solid var\(--line\)/);
    expect(last(".settings-page .settings-list")).toMatch(/background: var\(--field\)/);
  });

  it("sets the sheets on the ground (Settings) or a surface (the small ones), with a glass edge", () => {
    expect(last(".mode-guide")).toMatch(/background: var\(--bg\); box-shadow: 0 0 0 1px var\(--sheet-line\)/);
    expect(last(".confirm-dialog, .revert-body, .shortcuts")).toMatch(/background: var\(--field\); box-shadow: 0 0 0 1px var\(--glass-line\)/);
  });
});

describe("the message boxes", () => {
  it("gives the lists in what you sent in Step by step the answers' room, not the browser's 40px", () => {
    expect(css.match(/\.user-note-body ul, \.user-note-body ol \{([^}]*)\}/)?.[1] ?? "").toMatch(/padding-left:\s*20px/);
  });
});

describe("text you can select and copy", () => {
  it("includes a review's findings, what changed, notes and summary table", () => {
    for (const cls of [".finding-text", ".review-preface", ".review-changed", ".review-notes", ".review-table"]) {
      expect(selectable).toContain(cls);
    }
  });

  it("includes what the agent said between its steps, folded with the work or in the messages line", () => {
    expect(selectable).toContain(".step-note");
  });
});

describe("colours", () => {
  // The dark theme's two blocks: macOS's, when Settings follows it, and the one Settings forces.
  const system = css.match(/@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme\]\), :root\[data-theme="system"\] \{([^}]*)\}/)?.[1] ?? "";
  const forced = css.match(/:root\[data-theme="dark"\] \{([^}]*)\}/)?.[1] ?? "";
  // Deep ink's two, which change only the neutrals of the two above.
  const deepSystem = css.match(/:root\[data-dark="deep"\]\[data-theme="system"\] \{([^}]*)\}/)?.[1] ?? "";
  const deepForced = css.match(/:root\[data-dark="deep"\]\[data-theme="dark"\] \{([^}]*)\}/)?.[1] ?? "";
  // The Claude colours' two darks, the same way.
  const claudeSystem = css.match(/:root\[data-palette="claude"\]\[data-theme="system"\] \{([^}]*)\}/)?.[1] ?? "";
  const claudeForced = css.match(/:root\[data-palette="claude"\]\[data-theme="dark"\] \{([^}]*)\}/)?.[1] ?? "";
  const neutralSystem = css.match(/:root\[data-palette="neutral"\]\[data-theme="system"\] \{([^}]*)\}/)?.[1] ?? "";
  const neutralForced = css.match(/:root\[data-palette="neutral"\]\[data-theme="dark"\] \{([^}]*)\}/)?.[1] ?? "";
  const light = css.match(/:root \{([^}]*)\}/)?.[1] ?? "";
  const tokenIn = (block: string, name: string) => block.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})\\b`, "i"))?.[1] ?? "";
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  // Each declaration as "name: value", so the two dark blocks can be compared line for line.
  const declarations = (block: string) =>
    block
      .split(";")
      .map((d) => d.replace(/\/\*.*?\*\//g, "").trim())
      .filter(Boolean);

  it("gives a dark code block a background of its own, readable, on the pane and the chat card", () => {
    for (const block of [system, forced]) {
      const code = tokenIn(block, "code-bg");
      expect(code).not.toBe("");
      expect(code).not.toBe(tokenIn(block, "pane"));
      expect(code).not.toBe(tokenIn(block, "sidebar"));
      expect(contrast(tokenIn(block, "text"), code)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps a selected item's fill when the pointer is over it", () => {
    for (const sel of [".mode-guide-tab.active:hover", ".skill-row.active:hover", ".menu-row.current:hover", ".search-toggle.on:hover"]) {
      expect(css).toContain(sel);
    }
  });

  it("has the forced dark theme use the same colours as macOS's dark theme, so they can't drift apart", () => {
    expect(system).not.toBe("");
    expect(declarations(forced).filter((d) => !d.startsWith("color-scheme"))).toEqual(declarations(system));
    expect(deepSystem).not.toBe("");
    expect(declarations(deepForced)).toEqual(declarations(deepSystem));
    expect(claudeSystem).not.toBe("");
    expect(declarations(claudeForced)).toEqual(declarations(claudeSystem));
    expect(neutralSystem).not.toBe("");
    expect(declarations(neutralForced)).toEqual(declarations(neutralSystem));
  });

  it("keeps macOS's dark colours to \"system\", so no theme picks them up by accident", () => {
    const SYSTEM = ':root:not([data-theme]), :root[data-theme="system"]';
    const guarded = [...css.matchAll(/prefers-color-scheme: dark\) \{\s*([^{]*)\{/g)].map((m) => m[1].trim());
    expect(guarded.length).toBeGreaterThan(0);
    // Deep ink, Dark's other shade, is guarded the same way.
    const DEEP = ':root[data-dark="deep"]:not([data-theme]), :root[data-dark="deep"][data-theme="system"]';
    // So are the Claude app's two.
    const CLAUDE = ["claude", "neutral"].map((p) => `:root[data-palette="${p}"]:not([data-theme]), :root[data-palette="${p}"][data-theme="system"]`);
    expect(guarded.sort()).toEqual([SYSTEM, DEEP, ...CLAUDE].sort());
  });

  it("never sets Dark's words in pure white or its surfaces in pure black, which glares", () => {
    for (const block of [system, forced, deepSystem, deepForced, claudeSystem, claudeForced, neutralSystem, neutralForced]) {
      for (const name of ["text", "text-2", "lit-ink"]) expect(tokenIn(block, name), name).not.toMatch(/^(#ffffff)?$/i);
      for (const name of ["bg", "pane", "sidebar", "field", "code-bg"]) expect(tokenIn(block, name), name).not.toMatch(/^(#000000)?$/);
      expect(contrast(tokenIn(block, "text"), tokenIn(block, "bg"))).toBeLessThan(16);
    }
  });

  it("forces light by leaving the light tokens alone, and keeps macOS's dark tokens off a forced light", () => {
    expect(css).toMatch(/@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme\]\), :root\[data-theme="system"\] \{/);
    expect(css).toMatch(/:root\[data-theme="light"\] \{\s*color-scheme: light;?\s*\}/);
    expect(tokenIn(light, "bg")).toBe("#faf9f5");
  });

  it("keeps every colour in a token: rules use var(--…), not a hex or rgb value", () => {
    const rules = css
      .split("\n")
      // The blocks of tokens themselves, which are where colours are written.
      .filter((l) => !/^\s*--[\w-]+:/.test(l) && !/^:root\s*\{\s*--/.test(l))
      .filter((l) => /#[0-9a-f]{3,8}\b|rgba?\(/i.test(l.replace(/\/\*.*?\*\//g, "")));
    // A mask's #000 carries no colour; nothing else is left over.
    expect(rules.filter((l) => !l.includes("-webkit-mask"))).toEqual([]);
  });

  it("scales every font size by Settings' text size, so none is a bare px value", () => {
    expect(css).toMatch(/--font-scale: 1;/);
    expect(css).not.toMatch(/font(?:-size)?:\s*(?:\d+\s+)*\d+(?:\.\d+)?px/);
  });

  describe("small text that has to be read", () => {
    // Each rule is on one line. The tab track sits on the glass capsule, which is see-through, so the test checks the
    // opaque surfaces it's over (the pane and the chat card): the glass is a shade of them.
    const body = (sel: string) => css.split("\n").find((l) => l.startsWith(`${sel} {`)) ?? "";

    it("uses the readable muted text, not the faint or decorative grey, for placeholders and the tab track", () => {
      for (const sel of [".pane-tabs-track button", ".menu-search::placeholder", ".repro-input::placeholder"]) {
        expect(body(sel), sel).toMatch(/color:\s*var\(--muted-text\)/);
      }
    });

    it("keeps the readable muted text at 4.5:1 or more on the pane and the chat card, in every theme", () => {
      for (const block of [light, system, forced]) {
        for (const surface of ["pane", "sidebar"]) {
          const muted = tokenIn(block, "muted-text");
          const background = tokenIn(block, surface);
          expect(muted).not.toBe("");
          expect(background).not.toBe("");
          expect(contrast(muted, background)).toBeGreaterThanOrEqual(4.5);
        }
      }
    });
  });
});

describe("themes", () => {
  const themeBlock = (id: string) => css.match(new RegExp(`:root\\[data-theme="${id}"\\] \\{([^}]*)\\}`))?.[1] ?? "";
  const deepBlock = css.match(/:root\[data-dark="deep"\]\[data-theme="dark"\] \{([^}]*)\}/)?.[1] ?? "";
  const claudeLight = css.match(/:root\[data-palette="claude"\] \{([^}]*)\}/)?.[1] ?? "";
  const claudeDark = css.match(/:root\[data-palette="claude"\]\[data-theme="dark"\] \{([^}]*)\}/)?.[1] ?? "";
  const neutralLight = css.match(/:root\[data-palette="neutral"\] \{([^}]*)\}/)?.[1] ?? "";
  const neutralDark = css.match(/:root\[data-palette="neutral"\]\[data-theme="dark"\] \{([^}]*)\}/)?.[1] ?? "";
  // Deep ink is Dark with its own neutrals over it, so its block reads first; Claude's dark stands on its light block, then on Dark.
  const block = (id: string) =>
    id === "deep" ? deepBlock + themeBlock("dark") : id === "claude-light" ? claudeLight : id === "claude-dark" ? claudeDark + claudeLight + themeBlock("dark") : id === "neutral-light" ? neutralLight : id === "neutral-dark" ? neutralDark + neutralLight + themeBlock("dark") : themeBlock(id);
  const token = (b: string, name: string) => b.match(new RegExp(`--${name}:\\s*([^;]+);`))?.[1].trim() ?? "";
  const names = (b: string) => [...b.matchAll(/--([\w-]+):/g)].map((m) => m[1]);
  // Paper & Clay's two themes, its other dark, and the Claude app's two. Light's tokens are `:root` (its own block only sets the colour scheme); Dark's block gives
  // its own colours and takes the rest (motion, radii, markdown) from `:root`.
  const own: { id: string; picks: Picks | null }[] = [...THEMES.filter((t) => t.picks), { id: "deep", picks: DEEP_PICKS }, { id: "claude-light", picks: CLAUDE_LIGHT_PICKS }, { id: "claude-dark", picks: CLAUDE_DARK_PICKS }, { id: "neutral-light", picks: NEUTRAL_LIGHT_PICKS }, { id: "neutral-dark", picks: NEUTRAL_DARK_PICKS }];
  const rootBlock = css.match(/:root \{([^}]*)\}/)![1];

  it("is Light and Dark only: no other theme has a block", () => {
    expect(THEMES.filter((t) => t.picks).map((t) => t.id)).toEqual(["light", "dark"]);
    expect([...new Set([...css.matchAll(/data-dark="([\w-]+)"/g)].map((m) => m[1]))]).toEqual(["deep"]);
    const ids = [...css.matchAll(/data-theme="([\w-]+)"/g)].map((m) => m[1]);
    expect([...new Set(ids)].sort()).toEqual(["dark", "light", "system"]);
    expect([...new Set([...css.matchAll(/data-palette="([\w-]+)"/g)].map((m) => m[1]))]).toEqual(["claude", "neutral"]);
  });

  it("has Claude's dark set all that Claude's light does, so none of the light shows through in the dark", () => {
    for (const [light, dark] of [[claudeLight, claudeDark], [neutralLight, neutralDark]]) {
      expect(light).not.toBe("");
      expect(names(light).filter((n) => !names(dark).includes(n))).toEqual([]);
      // And no token that Lantern hasn't got.
      expect(names(dark).filter((n) => !names(rootBlock).includes(n))).toEqual([]);
    }
  });

  it("wears the Claude app's own values under Claude: its grounds, its words and its two clays", () => {
    // From the "claude" theme in the app's stylesheet (bg-000 to bg-300, text-100 and text-200, brand-000, and its fill for a button with words).
    const app = { light: ["#faf9f5", "#ffffff", "#f5f4ed", "#141413", "#3d3d3a"], dark: ["#262624", "#30302e", "#1f1e1d", "#faf9f5", "#c2c0b6"] };
    for (const [id, want] of [["claude-light", app.light], ["claude-dark", app.dark]] as const) {
      expect(["bg", "field", "side", "text", "text-2"].map((n) => resolve(id, n)), id).toEqual(want);
      expect([resolve(id, "accent"), resolve(id, "accent-fill")], id).toEqual(["#c6613f", "#ba5b3c"]);
    }
  });

  it("is greys and one blue under Claude (neutral), so nothing of Paper & Clay's warmth is left in its grounds and words", () => {
    const grounds = { "neutral-light": ["#ffffff", "#fafafa"], "neutral-dark": ["#191919", "#1f1f1f"] };
    for (const [id, want] of Object.entries(grounds)) {
      expect(["bg", "side"].map((n) => resolve(id, n)), id).toEqual(want);
      for (const n of ["bg", "pane", "sidebar", "side", "field", "panel", "bg-user", "code-bg", "line", "line-strong", "text", "text-2", "muted", "faint"]) expect(new Set(parseHex(resolve(id, n))).size, `${id}: ${n} is a grey`).toBe(1);
      expect([resolve(id, "accent"), resolve(id, "accent-fill"), resolve(id, "attn")], id).toEqual(["#257de0", "#2370cd", "#2370cd"]);
    }
  });

  it("sets words only on the clay that carries them: a rule with words on --accent holds an icon", () => {
    const bright = css.split("\n").filter((l) => /background: var\(--accent\);/.test(l) && /[^-]color: var\(--accent-text\)/.test(l)).map((l) => l.split(" {")[0]);
    expect(bright).toEqual([".send:not(:disabled)", ".diff-comment-add"]);
  });

  it("has deep ink change only the neutrals: clay and the colours that mean something stay Dark's", () => {
    const meaning = ["accent", "accent-soft", "accent-text", "accent-ink", "working", "unread", "attn", "notice", "add", "del", "del-soft", "error-bg", "auth-bg"];
    expect(names(deepBlock).filter((n) => meaning.includes(n))).toEqual([]);
    expect(names(deepBlock).filter((n) => !names(themeBlock("dark")).includes(n))).toEqual([]);
  });

  it("gives Dark its own value for every colour Light has", () => {
    const hexes = names(rootBlock).filter((n) => /^#[0-9a-f]{6,8}$/i.test(token(rootBlock, n)));
    // Text on a project's colour and on clay is the same in both.
    const shared = ["on-color", "on-attn", "accent-text", "accent"];
    expect(hexes.filter((n) => !shared.includes(n) && !names(block("dark")).includes(n))).toEqual([]);
  });

  it("gives each theme's swatch the colours its tokens have, so the picker shows what you get", () => {
    const fromCss = (id: string) => {
      const b = block(id) + rootBlock;
      return { bg: token(b, "bg"), panel: token(b, "field"), text: token(b, "text"), text2: token(b, "text-2"), accent: token(b, "accent"), line: token(b, "line") };
    };
    for (const t of own) expect(t.picks, t.id).toEqual(fromCss(t.id));
  });

  it("has one accent, clay (blue in Claude's neutral look), for the action, the work and what waits for you; done, a heads-up and critical have their own", () => {
    for (const { id } of own) {
      const t = (n: string) => resolve(id, n);
      expect(t("accent"), id).toBe(id.startsWith("neutral") ? "#257de0" : id.startsWith("claude") ? "#c6613f" : "#bb5a38");
      const [from, to] = id.startsWith("neutral") ? [205, 220] : [10, 25];
      for (const n of ["accent", "accent-fill", "accent-ink", "working", "attn", "attn-text"]) {
        expect(hueOf(t(n)), `${id}: ${n} is the accent's hue`).toBeGreaterThan(from);
        expect(hueOf(t(n)), `${id}: ${n} is the accent's hue`).toBeLessThan(to);
      }
      expect(t("unread"), `${id}: a finished chat is green, like an addition`).toBe(t("add"));
      expect(t("warn"), `${id}: a heads-up is ochre`).toBe(t("notice"));
      expect(hueOf(t("notice")), `${id}: notice is ochre`).toBeGreaterThan(30);
      expect(hueOf(t("notice")), `${id}: notice is ochre`).toBeLessThan(50);
      expect(t("sev-blocker"), `${id}: a blocker is critical, red`).toBe(t("del"));
    }
  });

  it("styles the shared controls the Paper & Clay way", () => {
    const rule = (sel: string) => css.split("\n").filter((l) => l.startsWith(`${sel} {`)).join("\n");
    // A plain button is a quiet fill with a soft corner; the primary one clay with white words.
    expect(rule("button")).toMatch(/background: var\(--fill-tertiary\)[^}]*border-radius: var\(--radius-btn\)/);
    expect(rule("button.primary")).toMatch(/background: var\(--accent-fill\); border-color: var\(--accent-edge\); color: var\(--accent-text\)/);
    // A delete that loses work is red words on a red wash, never a filled red button.
    expect(rule(".confirm-actions button.danger")).toMatch(/border: 1\.5px solid var\(--del\); background: var\(--del-soft\); color: var\(--del\)/);
    // A switch is clay when on; a picked choice has a plain fill.
    expect(css).toMatch(/input\[type="checkbox"\]\[role="switch"\][^{]*:checked \{ background: var\(--accent\); \}/);
    expect(rule(".general-choice:has(input:checked)")).toMatch(/background: var\(--bg-active\); color: var\(--text\); font-weight: 550/);
    // The toast and the side chat are glass; a menu is solid, so nothing reads through its rows.
    expect(rule(".hud, .aside")).toMatch(/background: var\(--glass\)[^}]*backdrop-filter: blur/);
    expect(rule(".menu")).toMatch(/border-radius: var\(--menu-radius\); background: var\(--field\)/);
  });

  // Body text 4.5:1 and large or interface text 3:1 (WCAG AA), on the surfaces they sit on.
  const bodyText: [string, string][] = [["text", "bg"], ["text", "pane"], ["text", "sidebar"], ["text", "code-bg"], ["text", "bg-user"], ["text", "info-bg"], ["text", "error-bg"], ["text", "auth-bg"], ["text-2", "pane"], ["text-2", "sidebar"], ["muted-text", "pane"], ["muted-text", "sidebar"], ["accent-text", "accent-fill"], ["add", "pane"], ["add", "sidebar"], ["del", "pane"], ["del", "sidebar"], ["warn", "pane"], ["attn-text", "sidebar"], ["sev-should-text", "pane"]];
  const uiText: [string, string][] = [["accent-text", "accent"], ["muted", "pane"], ["accent-ink", "bg"], ["attn", "bg"], ["working", "pane"], ["unread", "pane"], ["sev-blocker", "pane"]];

  it("keeps each theme's text readable: 4.5:1 for body text, 3:1 for interface colours", () => {
    for (const { id } of own) {
      const hex = (n: string) => resolve(id, n);
      for (const [fg, bg] of bodyText) expect(contrast(hex(fg), hex(bg)), `${id}: ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      for (const [fg, bg] of uiText) expect(contrast(hex(fg), hex(bg)), `${id}: ${fg} on ${bg}`).toBeGreaterThanOrEqual(3);
    }
  });

  it("keeps the diff's red and green apart in every theme: green and red, at least 90 degrees of hue apart", () => {
    const hue = (hex: string) => {
      const [r, g, b] = parseHex(hex).map((c) => c / 255);
      const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
      const h = max === r ? (g - b) / (max - min) : max === g ? 2 + (b - r) / (max - min) : 4 + (r - g) / (max - min);
      return (h * 60 + 360) % 360;
    };
    for (const { id } of own) {
      const [add, del] = [resolve(id, "add"), resolve(id, "del")];
      // Green is 60–180°, red is within 30° of 0° (either side).
      expect(hue(add), id).toBeGreaterThan(60);
      expect(hue(add), id).toBeLessThan(180);
      expect(Math.min(hue(del), 360 - hue(del)), id).toBeLessThan(30);
      expect(Math.abs(hue(add) - (hue(del) > 180 ? hue(del) - 360 : hue(del))), id).toBeGreaterThan(90);
    }
  });

  // A theme's value for a token, following var() to wherever it comes from: the theme's own block, else the defaults in :root.
  const resolve = (id: string, name: string, depth = 0): string => {
    const raw = token(block(id), name) || token(rootBlock, name);
    const ref = raw.match(/^var\(--([\w-]+)\)$/)?.[1];
    if (ref && depth < 5) return resolve(id, ref, depth + 1);
    if (raw === "currentColor") return resolve(id, "text");
    if (raw === "transparent") return resolve(id, "sidebar");
    return raw;
  };
  const hueOf = (hex: string) => {
    const [r, g, b] = parseHex(hex).map((c) => c / 255);
    const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
    if (max === min) return 0;
    const h = max === r ? (g - b) / (max - min) : max === g ? 2 + (b - r) / (max - min) : 4 + (r - g) / (max - min);
    return (h * 60 + 360) % 360;
  };

  describe("contrast", () => {
    // A theme's tokens as hex; a hover or active wash (#rrggbbaa) is laid over the surface it sits on.
    const hexOf = (id: string, name: string) => resolve(id, name).slice(0, 7);
    const wash = (id: string, name: string, over: string) => {
      const raw = resolve(id, name);
      return mix(resolve(id, over), raw.slice(0, 7), parseInt(raw.slice(7, 9) || "ff", 16) / 255);
    };
    const percent = (id: string, name: string) => parseFloat(resolve(id, name)) / 100;
    const surfaces = ["pane", "sidebar", "panel", "bg-subtle", "bg-user", "code-bg", "info-bg", "error-bg", "auth-bg"];
    const at = (id: string, label: string, fg: string, bg: string, min: number) => expect(contrast(fg, bg), `${id}: ${label}`).toBeGreaterThanOrEqual(min);
    const each = (fn: (id: string, t: (name: string) => string) => void) => {
      for (const { id } of own) fn(id, (name) => hexOf(id, name));
    };

    it("reads the text, secondary text and muted text on every surface and under every hover and selection", () => {
      each((id, t) => {
        for (const s of surfaces) {
          at(id, `text on ${s}`, t("text"), t(s), 4.5);
          at(id, `text-2 on ${s}`, t("text-2"), t(s), 4.5);
          at(id, `muted-text on ${s}`, t("muted-text"), t(s), 4.5);
        }
        for (const s of ["pane", "sidebar"]) {
          at(id, `text on ${s}, for body text`, t("text"), t(s), 7);
          at(id, `text on seg-thumb over ${s}`, t("text"), wash(id, "seg-thumb", s), 4.5);
          for (const w of ["bg-hover", "bg-active"]) {
            at(id, `text on ${w} over ${s}`, t("text"), wash(id, w, s), 4.5);
            at(id, `text-2 on ${w} over ${s}`, t("text-2"), wash(id, w, s), 4.5);
            at(id, `muted-text on ${w} over ${s}`, t("muted-text"), wash(id, w, s), 4.5);
          }
        }
        // The sidebar's own ground, a step darker than the paper, and its fills.
        for (const n of ["text", "text-2", "muted-text", "attn-text", "add"]) at(id, `${n} on side`, t(n), t("side"), 4.5);
        for (const w of ["bg-hover", "bg-active"]) for (const n of ["text", "muted-text", "attn-text"]) at(id, `${n} on ${w} over side`, t(n), wash(id, w, "side"), 4.5);
        // The selected row, and a small button's hover on a row.
        for (const n of ["text", "text-2"]) at(id, `${n} on fill-hover over side`, t(n), wash(id, "fill-hover", "side"), 4.5);
        at(id, "a muted icon on fill-hover over side", t("muted-text"), wash(id, "fill-hover", "side"), 3);
        for (const n of ["attn-text", "unread"]) at(id, `the ${n} dot on fill-hover over side`, t(n), wash(id, "fill-hover", "side"), 3);
        at(id, "the attn dot on side", t("attn"), t("side"), 3);
        // A project's own colour, mixed into the text the way its icon is.
        PROJECT_COLORS.forEach((c, i) => at(id, `project colour ${i + 1} on side`, mix(t("text"), c, percent(id, "pc-ink")), t("side"), 3));
        // The muted grey (icons, placeholders, the focus ring) is text-grade too; faint is for hints and marks, 3:1.
        for (const s of ["bg", "pane", "sidebar", "field"]) {
          at(id, `muted on ${s}`, t("muted"), t(s), 4.5);
          at(id, `faint on ${s}`, t("faint"), t(s), 3);
        }
      });
    });

    it("keeps the order text, then secondary text, then muted text, on the pane and the chat card", () => {
      each((id, t) => {
        for (const s of ["pane", "sidebar"]) {
          expect(contrast(t("text"), t(s)), `${id}: text vs text-2 on ${s}`).toBeGreaterThan(contrast(t("text-2"), t(s)));
          expect(contrast(t("text-2"), t(s)), `${id}: text-2 vs muted-text on ${s}`).toBeGreaterThan(contrast(t("muted-text"), t(s)));
        }
      });
    });

    it("reads every status colour as text on the surfaces it sits on, and its dot or ring at 3:1", () => {
      each((id, t) => {
        for (const n of ["add", "del", "warn", "attn-text", "sev-should-text"]) {
          for (const s of ["pane", "sidebar", "panel", "bg-subtle", "info-bg", "error-bg", "auth-bg"]) at(id, `${n} on ${s}`, t(n), t(s), 4.5);
        }
        // Answer and Look are clay words, on the pane or on a panel in the chat, at rest and under the pointer.
        for (const s of ["pane", "panel"]) {
          at(id, `accent-ink on ${s}`, t("accent-ink"), t(s), 4.5);
          for (const n of ["accent-ink", "text", "muted-text"]) at(id, `${n} on hover over ${s}`, t(n), wash(id, "bg-hover", s), 4.5);
          at(id, `attn (the dot, the rule) on ${s}`, t("attn"), t(s), 3);
        }
        at(id, "faint on panel (a report's time)", t("faint"), t("panel"), 3);
        // Working is a ring or a dot; its words are working-text.
        for (const s of ["pane", "sidebar"]) at(id, `working on ${s}`, t("working"), t(s), 3);
        for (const n of ["working-text", "unread", "sev-blocker"]) for (const s of ["pane", "sidebar"]) at(id, `${n} on ${s}`, t(n), t(s), 4.5);
        for (const n of ["attn", "sev-should", "accent-ink"]) for (const s of ["pane", "sidebar"]) at(id, `${n} on ${s}`, t(n), t(s), 3);
      });
    });

    // Light and Dark again, read straight from the file (Dark from macOS's block). A `--x-text` twin may be an alias of `--x`.
    it("keeps Light and macOS's Dark readable, read straight from their blocks", () => {
      const lightBlock = css.match(/:root \{([^}]*)\}/)?.[1] ?? "";
      const darkBlock = css.match(/@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme\]\), :root\[data-theme="system"\] \{([^}]*)\}/)?.[1] ?? "";
      const hex = (block: string, token: string) => block.match(new RegExp(`--${token}:\\s*(#[0-9a-f]{6})\\b`, "i"))?.[1] ?? "";
      for (const [name, block] of [["light", lightBlock], ["dark", darkBlock]] as const) {
        const t = (token: string) => hex(block, token) || hex(block, token.replace(/-text$/, ""));
        for (const surface of ["pane", "sidebar", "bg", "field"]) {
          at(name, `muted on ${surface}`, t("muted"), t(surface), 4.5);
          at(name, `muted-text on ${surface}`, t("muted-text"), t(surface), 4.5);
        }
        for (const surface of ["pane", "sidebar"]) {
          at(name, `working-text on ${surface}`, t("working-text"), t(surface), 4.5);
          at(name, `unread-text on ${surface}`, t("unread-text"), t(surface), 4.5);
        }
      }
    });

    it("reads the text on a primary button, a red confirm button, a check mark, an issue badge and the inbox badge", () => {
      each((id, t) => {
        at(id, "accent-text on accent-fill (words)", t("accent-text"), t("accent-fill"), 4.5);
        at(id, "accent-text on accent (an icon)", t("accent-text"), t("accent"), 3);
        for (const n of ["add", "del", "warn"]) at(id, `on-status on ${n}`, t("on-status"), t(n), 4.5);
        at(id, "on-attn on attn", t("on-attn"), t("attn"), 4.5);
        at(id, "a delete's red words on its wash", t("del"), t("del-soft"), 4.5);
        at(id, "lit-ink on a lit choice", t("lit-ink"), t("accent-soft"), 4.5);
        at(id, "a heads-up's words on its wash", t("notice"), t("notice-soft"), 4.5);
        at(id, "del on field", t("del"), t("field"), 4.5);
        at(id, "del on bg-subtle (the permission card)", t("del"), t("bg-subtle"), 4.5);
      });
    });

    it("draws a card's edge and separates the surfaces and the hover and selection fills from each other", () => {
      each((id, t) => {
        for (const s of ["pane", "sidebar"]) {
          at(id, `line-strong vs ${s}`, t("line-strong"), t(s), 1.5);
          at(id, `line vs ${s}`, t("line"), t(s), 1.1);
        }
        // The chat and the sidebar sit on the ground with the pane; cards and fields stand off it.
        expect(t("sidebar"), `${id}: the chat is on the ground`).toBe(t("pane"));
        at(id, "field vs pane", t("field"), t("pane"), 1.05);
        at(id, "sidebar vs bg-subtle", t("sidebar"), t("bg-subtle"), 1.04);
        at(id, "sidebar vs code-bg", t("sidebar"), t("code-bg"), 1.08);
        for (const s of ["pane", "sidebar"]) {
          at(id, `hover vs ${s}`, wash(id, "bg-hover", s), t(s), 1.07);
          at(id, `active vs ${s}`, wash(id, "bg-active", s), t(s), 1.1);
          at(id, `active vs hover over ${s}`, wash(id, "bg-active", s), wash(id, "bg-hover", s), 1.03);
        }
      });
    });

    it("draws the Storage panel's seven kinds in colours that show at 3:1 on the pane, the card and the panel, and tell apart from each other", () => {
      // CIE Lab distance (1976): about 2.3 is the least a person can tell apart; 20 is plainly different, side by side in a bar.
      const lab = (hex: string) => {
        const [r, g, b] = parseHex(hex).map((c) => c / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
        const f = (v: number) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
        const [x, y, z] = [(0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047, 0.2126 * r + 0.7152 * g + 0.0722 * b, (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883];
        return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
      };
      const apart = (a: string, b: string) => Math.hypot(...lab(a).map((v, i) => v - lab(b)[i]));
      const kinds = [1, 2, 3, 4, 5, 6, 7].map((n) => `storage-${n}`);
      // macOS's dark block is checked from the file as well as the forced one.
      const systemDark = css.match(/@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme\]\), :root\[data-theme="system"\] \{([^}]*)\}/)![1];
      const palettes: [string, (n: string) => string, string[]][] = [
        ["system dark", (n) => token(systemDark, n), ["pane", "sidebar", "field"].map((s) => token(systemDark, s))],
        ...own.map((o): [string, (n: string) => string, string[]] => [o.id, (n) => hexOf(o.id, n), ["pane", "sidebar", "field"].map((s) => hexOf(o.id, s))]),
      ];
      for (const [id, colour, surfaces] of palettes) {
        for (const n of kinds) {
          expect(colour(n), `${id}: ${n} is a hex colour`).toMatch(/^#[0-9a-f]{6}$/i);
          for (const s of surfaces) expect(contrast(colour(n), s), `${id}: ${n} on ${s}`).toBeGreaterThanOrEqual(3);
        }
        for (let i = 0; i < kinds.length; i++) {
          for (let j = i + 1; j < kinds.length; j++) expect(apart(colour(kinds[i]), colour(kinds[j])), `${id}: ${kinds[i]} vs ${kinds[j]}`).toBeGreaterThanOrEqual(20);
        }
      }
    });

    it("tints a project's chip so its letter reads, on the chip and on the card", () => {
      each((id, t) => {
        for (const pc of PROJECT_COLORS) {
          const letter = mix(t("text"), pc, percent(id, "pc-ink"));
          at(id, `${pc} letter on its chip`, letter, mix(t("bg"), pc, percent(id, "pc-tint")), 4.5);
          at(id, `${pc} letter on the card`, letter, t("sidebar"), 4.5);
        }
      });
    });

    it("draws code in colours that read on the editor and on a code block (comments 4:1)", () => {
      each((id, t) => {
        const syntax = syntaxFor(isDark(t("pane")), id.split("-")[0]);
        for (const [role, raw] of Object.entries(syntax)) {
          const min = role === "comment" ? 4 : 4.5;
          at(id, `${role} on the editor`, raw, t("pane"), min);
          at(id, `${role} on a code block`, raw, t("md-pre-bg"), min);
        }
        at(id, "text on a code block", t("text"), t("md-pre-bg"), 4.5);
      });
    });

    it("reads the text on a diagram's node, new, changed and removed", () => {
      each((id, t) => {
        for (const [colour, amount] of [["#2ea043", 0.2], ["#d9a300", 0.2], ["#e5484d", 0.133]] as const) {
          at(id, `text on a ${colour} node`, t("text"), mix(t("sidebar"), colour, amount), 4.5);
        }
      });
    });
  });

  describe("markdown tokens", () => {
    const md = names(rootBlock).filter((n) => n.startsWith("md-"));

    it("are in the defaults, and Dark leaves them alone, so both themes style their text one way", () => {
      expect(md).toEqual(expect.arrayContaining(["md-strong", "md-code-bg", "md-code-text", "md-link", "md-quote-bar", "md-heading", "md-pre-bg", "md-th-bg", "md-marker"]));
      for (const b of [css.match(/:root\[data-theme="dark"\] \{([^}]*)\}/)![1], css.match(/:root:not\(\[data-theme\]\), :root\[data-theme="system"\] \{([^}]*)\}/)![1]]) {
        expect(names(b).filter((n) => /^(md|user|caret)-/.test(n))).toEqual([]);
      }
      // The text's own colour, inline code on the raised step, and so on.
      expect(token(rootBlock, "md-strong")).toBe("currentColor");
      expect(token(rootBlock, "md-strong-weight")).toBe("bolder");
      expect(token(rootBlock, "md-code-bg")).toBe("var(--bg-user)");
      expect(token(rootBlock, "md-link")).toBe("var(--text)");
      expect(token(rootBlock, "md-link-line")).toBe("var(--faint)");
      expect(token(rootBlock, "md-quote-bar")).toBe("var(--line-strong)");
      expect(token(rootBlock, "md-quote-text")).toBe("var(--text-2)");
      expect(token(rootBlock, "md-th-bg")).toBe("transparent");
      expect(token(rootBlock, "md-pre-head-text")).toBe("var(--muted)");
    });

    it("are what the markdown rules use", () => {
      const rule = (sel: string) => css.split("\n").find((l) => l.startsWith(`${sel} {`)) ?? "";
      expect(rule(".msg.assistant strong")).toMatch(/color: var\(--md-strong\)/);
      expect(rule(".msg.assistant code")).toMatch(/background: var\(--md-code-bg\); color: var\(--md-code-text\)/);
      expect(rule(".msg.assistant a")).toMatch(/color: var\(--md-link\)/);
      expect(rule(".msg.assistant blockquote")).toMatch(/var\(--md-quote-bar\)/);
      expect(rule(".code-block")).toMatch(/background: var\(--md-pre-bg\)/);
      expect(rule(".msg.assistant .md-table th")).toMatch(/background: var\(--md-th-bg\)/);
    });

    it("read at 4.5:1 or more in Light and Dark: bold, headings, links, inline code, quotes, table headers and code headers", () => {
      for (const { id } of own) {
        const on = (fg: string, bg: string, min = 4.5) => expect(contrast(resolve(id, fg), resolve(id, bg)), `${id}: ${fg} on ${bg}`).toBeGreaterThanOrEqual(min);
        for (const surface of ["pane", "sidebar"]) for (const n of ["md-strong", "md-heading", "md-link", "md-em"]) on(n, surface);
        on("md-code-text", "md-code-bg");
        on("md-pre-text", "md-pre-bg");
        // A code block's header keeps Light's and Dark's muted grey unless the theme gives it a bar of its own.
        if (token(block(id), "md-pre-head-bg")) on("md-pre-head-text", "md-pre-head-bg");
        on("md-quote-text", "md-quote-bg");
        on("md-th-text", "md-th-bg");
        // A quote's bar (where the theme gives it a colour; the others keep their line's) and a list's bullets are marks, not text: 3:1.
        if (token(block(id), "md-quote-bar")) on("md-quote-bar", "sidebar", 3);
        on("md-marker", "sidebar", 3);
      }
    });
  });

  it("leaves the stylesheet's corners to tokens: no radius above 2px is hard-coded", () => {
    const fixed = [...css.matchAll(/border-radius:([^;}]*)/g)].flatMap((m) => [...m[1].matchAll(/([\d.]+)px/g)].map((n) => parseFloat(n[1])));
    expect(fixed.filter((px) => px > 2)).toEqual([]);
  });

});

describe("the chat", () => {
  const rule = (sel: string) => css.split("\n").find((l) => l.startsWith(`${sel} {`)) ?? "";

  it("stands on its end when it is short, with its top still in reach when it is long", () => {
    expect(rule(".chat > :first-child")).toMatch(/margin-top: auto/);
    expect(rule(".chat")).not.toMatch(/justify-content/);
  });

  it("floats the button back to the end on the words, which keep no room for it", () => {
    expect(rule(".jump-latest")).toMatch(/position: absolute/);
    expect(css.split("}").filter((r) => /:has\([^)]*jump-latest/.test(r))).toEqual([]);
  });
});

describe("the buttons under a message", () => {
  it("show a disabled one at half strength wherever a usable one is shown in full", () => {
    const rules = css.split("}").map((rule) => rule.replace(/\/\*[\s\S]*?\*\//g, "").split("{")).filter((r) => r.length === 2);
    const full = rules.filter(([, body]) => /opacity:\s*1\b/.test(body)).flatMap(([names]) => names.split(",").map((s) => s.trim())).filter((s) => /\.msg-action(?![\w-])/.test(s));
    expect(full.filter((s) => !s.endsWith(":not(:disabled)"))).toEqual([]);
    const half = rules.filter(([, body]) => /opacity:\s*0\.5\b/.test(body)).flatMap(([names]) => names.split(",").map((s) => s.trim()));
    // The row is what comes and goes; the button's own strength is this rule's alone.
    expect(half).toContain("button.msg-action:disabled");
    for (const s of full) expect(half).toContain(s.replace(/:not\(:disabled\)$/, ":disabled"));
  });
});
