import type { Artifact, ArtifactKind } from "../lib/artifacts";

/**
 * `&artifacts`: a folder that has been worked in for weeks, with 40 artifacts whose names are long and much alike, for the
 * Artifacts tab. Among them: a page over 1 MB, one too big for a picture, one only its script draws, and one whose file is
 * gone by the time it is read. `&artifacts=slow` has each page take a second and a half to come, to see the previews fill in.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Name, hours ago, title (none: the file has no title of its own), and its size when that matters. */
const SHELF: [name: string, ago: number, title?: string, size?: number][] = [
  ["pr-lum-3608-2.html", 0.4, "Offline sync: review of the second pass"],
  ["lum-3496-draft-pr-texts.md", 1.2, "Draft texts for the form field pull requests"],
  ["pr-lum-3608.html", 2.6, "Offline sync: review of the first pass"],
  ["lum-3608-sync-states.mmd", 5],
  ["lum-3608-review-findings.md", 7, "Review findings, offline sync"],
  ["checkout-funnel-week-52.html", 22, "Checkout funnel, week 52"],
  ["lum-3496-field-truncation-before-after.html", 25, "Form field truncation, before and after"],
  ["lum-3496-field-truncation-variants.html", 27, "Form field truncation, three variants"],
  ["architecture-map.svg", 30, "Services and what they call"],
  ["home-redesign-round-3.html", 49, "Home, round 3"],
  ["home-redesign-round-2.html", 53, "Home, round 2"],
  ["home-redesign-round-1.html", 57, "Home, round 1"],
  ["api-latency-by-route.html", 74, "API latency by route"],
  ["recording-of-every-screen.html", 78, "Every screen, with its pictures", 6_400_000],
  ["lum-3441-migration-plan.md", 98, "Moving attachments to the new bucket"],
  ["lum-3441-migration-flow.mmd", 99],
  ["live-queue-monitor.html", 122, "Live queue monitor"],
  ["pr-lum-3441-attachments.html", 126, "Attachments: review before merge", 1_300_000],
  ["pr-lum-3441-attachments-2.html", 146, "Attachments: review after fixes"],
  ["release-1-48-checklist.md", 170, "Release 1.48 checklist"],
  ["release-1-48-notes-draft.md", 172, "What's new in 1.48"],
  ["notification-timing-chart.svg", 195],
  ["lum-3390-permissions-matrix.html", 218, "Who can do what: the permissions matrix"],
  ["lum-3390-permissions-matrix-2.html", 220, "Who can do what, with guests"],
  ["onboarding-drop-off.html", 243, "Where new teams stop"],
  ["support-themes-november.html", 266, "What support heard in November"],
  ["lum-3377-signature-field-mockup.html", 290, "Signature field on small phones"],
  ["lum-3377-signature-field-mockup-dark.html", 291, "Signature field on small phones, dark"],
  ["auth-flow.mmd", 340],
  ["maps/session-refresh.mmd", 341],
  ["maps/session-refresh-after-fix.mmd", 364],
  ["crash-report-ios-26-2.html", 390, "The iOS 26.2 crash, explained"],
  ["pr-lum-3312-search-index.html", 436, "Search index: what the change does"],
  ["pr-lum-3312-search-index-follow-up.html", 460, "Search index: follow-up"],
  ["build-times-by-target.html", 510, "Build times by target"],
  ["quarter-in-numbers.html", 560, "The quarter in numbers"],
  ["lum-3298-date-picker-options.html", 610, "Date picker, four options"],
  ["test-suite-slowest.md", 680, "The slowest 20 tests"],
  ["lum-3260-export-formats.md", 760, "Which export formats people use"],
  ["getting-started-with-the-api.html", 910, "Getting started with the API"],
];

const KINDS: Record<string, ArtifactKind> = { html: "html", svg: "svg", md: "markdown", mmd: "mermaid" };

export function shelf(folder: string, now = Date.now()): Artifact[] {
  return SHELF.map(([name, ago, title, size]) => ({
    name,
    path: `${folder}/.lantern/artifacts/${name}`,
    kind: KINDS[name.split(".").pop()!],
    modified: now - ago * (ago < 24 ? HOUR : DAY / 24),
    size: size ?? 4_000 + name.length * 90,
    title: title ?? null,
  }));
}

const titleOf = (name: string) => SHELF.find(([n]) => n === name)?.[2] ?? name;

/** A Markdown or Mermaid one's text; the one that is gone answers as the app does. */
export function shelfText(name: string): string {
  if (name === "lum-3608-review-findings.md") throw "That artifact is gone.";
  if (name.endsWith(".mmd")) {
    return name.includes("sync") || name.includes("migration")
      ? "flowchart LR\n  Draft --> Queued --> Sending\n  Sending --> Saved\n  Sending --> Failed --> Queued"
      : "sequenceDiagram\n  App->>Gateway: request, old token\n  Gateway-->>App: 401\n  App->>Auth: refresh\n  Auth-->>App: new token\n  App->>Gateway: request again";
  }
  return `# ${titleOf(name)}\n\nThree of the five places are settled. Two need an answer before Thursday, and both are about what happens when a phone comes back online halfway through.\n\n## What is settled\n\n- The queue keeps its order, also after a restart\n- A failed upload is tried again after 2, 8 and 30 seconds\n- Nobody loses a draft\n\n## What is open\n\n| Question | Who | When |\n| --- | --- | --- |\n| Two edits to one field | Design | Tue |\n| Files over 20 MB | Platform | Thu |\n\nThe second one matters most: 4% of uploads are over the limit.`;
}

const bars = (seed: number, n: number) =>
  Array.from({ length: n }, (_, i) => `<i style="height:${28 + ((seed * 31 + i * 47) % 70)}%"></i>`).join("");
const rows = (n: number) => Array.from({ length: n }, (_, i) => `<tr><td>${["Drafts", "Uploads", "Exports", "Search", "Sign-in", "Reports", "Alerts"][i % 7]}</td><td>${(i * 37) % 90}%</td><td>${(i * 13) % 40} ms</td></tr>`).join("");

const STYLE = `
main { max-width: 820px; margin: 0 auto; padding: 32px 24px; } h1 { font-size: 34px; margin: 0 0 10px; } p { font-size: 17px; color: var(--text-2); }
.tiles { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin: 24px 0; } .tiles div { padding: 18px; border-radius: 12px; background: var(--bg-subtle); font-size: 15px; color: var(--muted); } .tiles b { display: block; font-size: 32px; color: var(--text); }
.bars { display: flex; align-items: flex-end; gap: 12px; height: 260px; border-bottom: 1px solid var(--line-strong); } .bars i { flex: 1; border-radius: 6px 6px 0 0; background: var(--series-1); } .bars i:nth-child(3n) { background: var(--series-2); }
table { width: 100%; font-size: 16px; } td { padding: 10px; }
.phones { display: flex; justify-content: center; gap: 36px; padding: 40px 0; } .phones div { width: 220px; height: 440px; border-radius: 34px; border: 8px solid #26241f; background: #fbf7ef; overflow: hidden; } .phones div::before { content: ""; display: block; height: 120px; background: #d97757; } .phones div::after { content: ""; display: block; margin: 20px; height: 180px; border-radius: 14px; background: repeating-linear-gradient(#e8dfd0 0 34px, #fbf7ef 34px 46px); }
.phones.dark div { background: #1d1c1a; } .phones.dark div::after { background: repeating-linear-gradient(#35332e 0 34px, #1d1c1a 34px 46px); }`;

function body(name: string): string {
  const title = titleOf(name);
  const seed = name.length;
  // Only its script draws this one: a preview, which runs none, has just the words that say so.
  if (name === "live-queue-monitor.html") return `<div id="app"></div><script>document.getElementById("app").innerHTML = "<main><h1>Live queue monitor</h1><p>Drawn by a script.</p></main>"</script>`;
  if (/home|mockup|variants|options/.test(name)) return `<div style="min-height:100vh;background:${name.includes("dark") ? "#11100e" : "#ece4d6"}"><div class="phones${name.includes("dark") ? " dark" : ""}"><div></div><div></div><div></div></div></div>`;
  if (/funnel|latency|numbers|times|drop/.test(name)) return `<main><h1>${title}</h1><div class="tiles"><div><b>${seed * 3}k</b>visits</div><div><b>${seed % 9}.${seed % 7}%</b>finish</div><div><b>+${seed % 12}%</b>on last week</div></div><div class="bars">${bars(seed, 12)}</div></main>`;
  if (/matrix|support|crash/.test(name)) return `<main><h1>${title}</h1><p>Counted from the last four weeks. The rows are ordered by how often it came up.</p><table>${rows(14)}</table></main>`;
  return `<main><h1>${title}</h1><p>What changes for the person using the app, what was checked, and what is left to decide.</p><div class="tiles"><div><b>${seed % 14}</b>files</div><div><b>${seed % 5}</b>questions</div><div><b>${seed % 3}</b>blockers</div></div><p>The queue now lives in one place. A draft that fails to send stays in it with the reason, so nothing is lost when the phone goes offline halfway.</p><table>${rows(8)}</table></main>`;
}

const SVG = (name: string) =>
  name.includes("map")
    ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 600" font-family="system-ui" font-size="22"><rect width="960" height="600" fill="#f7f3ea"/><g fill="#fff" stroke="#8a7a5c" stroke-width="2"><rect x="60" y="240" width="190" height="90" rx="14"/><rect x="380" y="90" width="190" height="90" rx="14"/><rect x="380" y="240" width="190" height="90" rx="14"/><rect x="380" y="390" width="190" height="90" rx="14"/><rect x="700" y="240" width="190" height="90" rx="14"/></g><path d="M250 285h130M250 285l130-150M250 285l130 150M570 285h130M570 135l130 150M570 435l130-150" stroke="#bb5a38" stroke-width="3" fill="none"/><g fill="#2b2823" text-anchor="middle"><text x="155" y="292">App</text><text x="475" y="142">Sync</text><text x="475" y="292">Gateway</text><text x="475" y="442">Files</text><text x="795" y="292">Database</text></g></svg>`
    : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 600"><rect width="960" height="600" fill="#10201c"/><path d="M60 480 180 420 300 440 420 300 540 330 660 180 780 220 900 90" fill="none" stroke="#5fd08a" stroke-width="8" stroke-linejoin="round"/></svg>`;

/** The address a frame loads instead of `lantern-artifact://`, which a browser can't serve; null for any other address. */
function stand(address: string, vars: Record<string, string>): string | null {
  const at = /^lantern-artifact:\/\/localhost\/mock\/([^?]+)/.exec(address);
  if (!at) return null;
  const name = decodeURIComponent(at[1]);
  if (name.endsWith(".svg")) return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(SVG(name))}`;
  const theme = Object.entries(vars).map(([k, v]) => `${k}:${v}`).join(";");
  const base = `:root{${theme}} html{color-scheme:var(--color-scheme)} body{margin:0;background:var(--pane);color:var(--text);font:15px/1.5 var(--ui)}`;
  // The big one really is big: its weight is in a comment, as a page's inline pictures are in its source.
  const weight = name === "pr-lum-3441-attachments.html" ? `<!--${"x".repeat(1_300_000)}-->` : "";
  return `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><title>${titleOf(name)}</title><style>${base}${STYLE}</style>${body(name)}${weight}`)}`;
}

let vars: Record<string, string> = {};
export const shelfTheme = (next: Record<string, string>) => void (vars = next);

/** Has every frame that asks for the mock's artifacts get them. Only in the demo, and only their address changes: the sandbox is the app's. */
export function serveShelf(slow: boolean): void {
  const real = Element.prototype.setAttribute;
  HTMLIFrameElement.prototype.setAttribute = function (key: string, value: string) {
    const address = key === "src" ? stand(value, vars) : null;
    if (address === null) return real.call(this, key, value);
    if (slow) window.setTimeout(() => real.call(this, key, address), 1_500);
    else real.call(this, key, address);
  };
}
