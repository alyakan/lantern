import { readColors, pageIsDark } from "./theme";

/**
 * What stands in front of every live view, so the shortest HTML already looks like Lantern: the theme's colours, the window's
 * own text size, plain elements finished, and a few classes. The phone's is WidgetStyle.swift (LanternDesign): the same names,
 * so a view written for one looks right on the other; here controls are a pointer's size, not a finger's.
 *
 * The page is painted the card's own colour, since it stands over its own picture and must cover it.
 */

const COLORS = ["bg", "pane", "sidebar", "field", "bg-subtle", "panel", "bg-hover", "code-bg", "line", "line-strong", "text", "text-2", "faint", "accent", "accent-text", "accent-ink", "accent-soft", "add", "del", "attn", "working", "notice"];

const SERIES = {
  light: ["#1d6fd6", "#c4570c", "#1f8a4c", "#8a4fc7", "#0f8a8f", "#c2307a", "#8a7a10"],
  dark: ["#5aa2ff", "#f0914a", "#5fd08a", "#b48bf0", "#4ccfd0", "#f074b0", "#e3c341"],
};

const rgb = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

/** `hex` ("#rrggbb" or with "aa") as it looks over `under`: a see-through ground would show the picture behind the view. */
export function solid(hex: string, under: string): string {
  if (hex.length < 9) return hex;
  const a = parseInt(hex.slice(7, 9), 16) / 255;
  const below = rgb(under);
  return `#${rgb(hex).map((c, i) => Math.round(c * a + below[i] * (1 - a)).toString(16).padStart(2, "0")).join("")}`;
}

/** The style for the theme on the page now. `scale`: Settings' text size. Never holds a `<`, so it can't end its own element. */
export function liveViewStyle(scale = parseFloat(document.documentElement.style.getPropertyValue("--font-scale")) || 1): string {
  const dark = pageIsDark();
  const read = readColors([...COLORS, "muted-text"]);
  const base = dark ? "#1f1e1b" : "#ffffff";
  const ground = solid(read.field ?? read.bg ?? base, solid(read.bg ?? base, base));
  const colors = { ...read, muted: read["muted-text"] ?? read["text-2"], field: ground };
  delete (colors as Record<string, string>)["muted-text"];
  const vars = Object.entries(colors).flatMap(([name, value]) => (value ? [`--${name}:${value}`] : []));
  const font = (name: string, fallback: string) => {
    const set = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return set && !/[<{};]/.test(set) ? set : fallback;
  };
  vars.push(`--ui:${font("--ui", "-apple-system,system-ui,sans-serif")}`, `--mono:${font("--mono", "Menlo,ui-monospace,monospace")}`);
  SERIES[dark ? "dark" : "light"].forEach((c, i) => vars.push(`--series-${i + 1}:${c}`));
  const arrow = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8' fill='none' stroke='%23${(colors.muted ?? "#777777").slice(1, 7)}' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M1.5 1.5 6 6l4.5-4.5'/%3E%3C/svg%3E")`;
  return `:root{${vars.join(";")};--box:var(--bg-subtle);--soft:var(--accent-soft);--radius:6px;--radius-md:8px;--card-radius:10px;--ground:${ground};--color-scheme:${dark ? "dark" : "light"};color-scheme:${dark ? "dark" : "light"}}
*,*::before,*::after{box-sizing:border-box}
html{font-size:${(14 * scale).toFixed(2)}px;-webkit-text-size-adjust:100%;overflow-x:auto;overflow-y:hidden;background:var(--ground)}
html::-webkit-scrollbar{display:none}
html,body{height:auto!important;min-height:0!important;margin:0;padding:0}
body{-webkit-user-select:none;cursor:default;-webkit-font-smoothing:antialiased;display:flow-root;padding:2px 10px 8px;color:var(--text);font:1rem/1.5 var(--ui);overflow-wrap:break-word;font-variant-numeric:tabular-nums}
input,textarea{-webkit-user-select:text}
body>*:first-child,.card>*:first-child{margin-top:0}
body>*:last-child,.card>*:last-child{margin-bottom:0}
h1,h2,h3,h4,h5,h6{margin:.9rem 0 .35rem;line-height:1.3;font-weight:600;text-wrap:balance}
h1,h2{font-size:1.14rem}
h3{font-size:1rem}
h4,h5,h6{font-size:.86rem;color:var(--muted)}
p,ul,ol,dl,figure,pre,blockquote{margin:.5rem 0}
ul,ol{padding-left:1.3rem}
li{margin:.2rem 0}
li::marker{color:var(--muted)}
a{color:inherit;text-decoration:underline}
small,figcaption,.quiet{font-size:.86rem;color:var(--muted)}
strong,b,dt{font-weight:600}
dd{margin:0 0 .4rem}
code,kbd,pre{font-family:var(--mono);font-size:.86rem}
code{background:var(--code-bg);border-radius:5px;padding:.05em .3em}
pre{background:var(--code-bg);border-radius:var(--radius-md);padding:.6rem .75rem;white-space:pre-wrap}
pre code{background:none;padding:0;font-size:1em}
blockquote{padding:0 0 0 .8rem;border-left:2px solid var(--line-strong);color:var(--text-2)}
hr{border:0;border-top:1px solid var(--line);margin:.8rem 0}
img,svg,canvas,video{max-width:100%;height:auto}
svg{display:block;margin:.5rem auto;color:var(--text)}
svg text{fill:currentColor;font-family:var(--ui)}
table{width:100%;border-collapse:collapse;margin:.5rem 0;font-size:.93rem;line-height:1.35}
caption{text-align:left;font-size:.86rem;color:var(--muted);padding-bottom:.3rem}
th,td{text-align:left;vertical-align:top;padding:.45rem .8rem .45rem 0}
th:last-child,td:last-child{padding-right:0}
th{font-size:.86rem;font-weight:600;color:var(--muted)}
thead th{border-bottom:1px solid var(--line-strong)}
tbody tr+tr>*{border-top:1px solid var(--line)}
tbody th{color:var(--text);font-size:.93rem}
button,input,select,textarea{font:inherit;color:var(--text);margin:0}
button,input[type=button],input[type=reset],input[type=submit]{-webkit-appearance:none;appearance:none;min-height:max(30px,2.1rem);padding:.25rem .8rem;border:1px solid var(--line-strong);border-radius:var(--radius-md);background:var(--box);font-size:.93rem;font-weight:500;line-height:1.2}
button:hover,input[type=button]:hover{background:linear-gradient(var(--bg-hover),var(--bg-hover)),var(--box)}
button:disabled,input:disabled,select:disabled{opacity:.45}
input[type=range]{width:100%;height:28px;accent-color:var(--accent)}
input[type=checkbox],input[type=radio]{width:1.05rem;height:1.05rem;accent-color:var(--accent);vertical-align:-.15rem;flex:none}
label:has(>input[type=checkbox]),label:has(>input[type=radio]){display:flex;align-items:center;gap:.5rem;min-height:28px}
select,textarea,input[type=text],input[type=number],input[type=search],input[type=email],input:not([type]){-webkit-appearance:none;appearance:none;width:100%;min-height:max(30px,2.1rem);padding:.3rem .65rem;border:1px solid var(--line-strong);border-radius:var(--radius-md);background-color:var(--box)}
select{padding-right:2rem;background-image:${arrow};background-repeat:no-repeat;background-position:right .7rem center}
textarea{min-height:4.5rem}
::placeholder{color:var(--faint)}
progress{-webkit-appearance:none;appearance:none;display:block;width:100%;height:.5rem;margin:.4rem 0;border:0;border-radius:99px;overflow:hidden;background:var(--line)}
progress::-webkit-progress-bar{background:var(--line)}
progress::-webkit-progress-value{background:var(--accent);border-radius:99px}
:focus-visible{outline:2px solid var(--accent-ink);outline-offset:2px}
.card{background:var(--box);border:1px solid var(--line);border-radius:var(--card-radius);padding:.7rem .8rem;margin:.6rem 0;min-width:0}
.row{display:flex;flex-wrap:wrap;align-items:center;gap:.6rem;margin:.6rem 0}
.row>*{margin:0;min-width:0}
.row>:is(button,input[type=button],input[type=submit],input[type=reset]){min-width:fit-content}
.row>.card{flex:1 1 8rem;align-self:stretch}
.row>input[type=range]{flex:1 1 10rem}
.row>select{width:auto}
.grid{display:grid;gap:.6rem;margin:.6rem 0;grid-template-columns:repeat(auto-fit,minmax(min(100%,9.5rem),1fr))}
.grid>*{margin:0;min-width:0}
.big{display:block;font-size:1.75rem;font-weight:600;line-height:1.15;letter-spacing:-.01em}
.good{color:var(--add)}
.bad{color:var(--del)}
.good:not(tr,.card)::before,.card.good>:first-child::before{content:"✓\\00a0" / "Good: "}
.bad:not(tr,.card)::before,.card.bad>:first-child::before{content:"✕\\00a0" / "Bad: "}
.card.good{color:var(--text);border-color:var(--add)}
.card.bad{color:var(--text);border-color:var(--del)}
.segmented{display:flex;flex-wrap:wrap;gap:2px;margin:.6rem 0;padding:3px;border:1px solid var(--line-strong);border-radius:var(--radius-md);background:var(--box)}
.segmented>button{flex:1 1 auto;margin:0;border-color:transparent;background-color:transparent}
.segmented>button[aria-pressed=true]{background:var(--soft);border-color:var(--accent-ink);box-shadow:none}
.segmented>button[aria-pressed=true]::after{content:"\\00a0✓" / ""}
.pick{text-align:left}
.chips{display:flex;flex-wrap:wrap;gap:.45rem;margin:.6rem 0}
.chips>*{margin:0;border-radius:99px;font-size:.9rem}
.pick[aria-pressed=true],.pick.on,.chips>[aria-pressed=true],.chips>.on,button[aria-pressed=true]{background:var(--soft);border-color:var(--accent-ink)}
.pick[aria-pressed=true]::after,.pick.on::after,.chips>[aria-pressed=true]::after,.chips>.on::after{content:"\\00a0✓" / ""}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:1ms!important;animation-iteration-count:1!important;transition-duration:1ms!important;scroll-behavior:auto!important}}`;
}
