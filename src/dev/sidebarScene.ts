import type { SavedChat } from "../lib/restore";
import type { UiEvent } from "../types";

/**
 * Dev only (`?mock=nofolder&sidebar`): the sidebar as it is after weeks of work, to design and photograph it. Six projects (two of
 * them folded), over thirty chats, many with long names, a coordinator with fifteen threads, and chats that wait for the user,
 * work, or finished unread. `&sidebar=coordinator` unfolds the coordinator's threads, `&sidebar=one` shows one project alone,
 * `&sidebar=quiet` has nothing going on. Two accounts, and a phone connected. `&width=200` is how wide the sidebar starts.
 */

const AT = "/Users/you/projects";
export const SIDEBAR_FOLDERS = [`${AT}/storefront`, `${AT}/mobile-app`, `${AT}/billing-service`, `${AT}/design-system`, `${AT}/infra`, `${AT}/field-notes`];
const [STORE, MOBILE, BILLING, DESIGN, INFRA, NOTES] = SIDEBAR_FOLDERS;

const CHATS: Record<string, string[]> = {
  [STORE]: ["Checkout stays signed in after a long pause", "Fix the flaky cart test", "Why is search slow on the first load?", "Product photos keep their place while the page loads", "Rename the promo codes table", "Dark mode for the order page"],
  [MOBILE]: ["Coordinator"],
  [BILLING]: ["Invoices in the customer's own currency, with the exchange rate of the day", "Retry failed webhooks", "Tax rates for Norway", "Clean up old migrations", "Refunds over 90 days"],
  [DESIGN]: ["Buttons with one size too many", "Tokens for spacing", "Icon set review"],
  [INFRA]: ["Move the build cache to the new bucket", "Why did last night's deploy take 40 minutes?", "Rotate the staging certificates"],
  [NOTES]: ["Outline the talk on offline sync", "Summarise the interviews"],
};
const THREADS = ["Sign in with a passkey", "Photos in messages", "New order on one page", "Highlights in long answers", "Tablet layout: one column in portrait", "Uploads come back after a flight", "Accessibility sweep", "Release notes for 4.2", "Crash on launch", "Faster cold start", "Haptics on the picker", "Settings search", "Widgets on the lock screen", "Offline banner", "Translations for German and Dutch"];

/** What goes on in some of them, by title. */
const GOING: Record<string, "waiting" | "running" | "unread" | "background"> = {
  "Fix the flaky cart test": "waiting",
  "Product photos keep their place while the page loads": "running",
  "Dark mode for the order page": "unread",
  "Retry failed webhooks": "unread",
  "Tax rates for Norway": "running",
  "Rotate the staging certificates": "waiting",
  "Move the build cache to the new bucket": "background",
  "Photos in messages": "waiting",
  "New order on one page": "running",
  "Release notes for 4.2": "unread",
};

const idOf = (title: string) => `scene-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
const scene = () => (typeof location === "undefined" ? null : new URLSearchParams(location.search).get("sidebar"));

/** What the app finds saved when it starts: the chats that were open, the folded projects, the accounts. */
export function saveSidebarScene(): void {
  const put = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));
  const chat = (folder: string, title: string, more: Partial<SavedChat> = {}): SavedChat => ({ sessionId: idOf(title), folder, title, draft: "", active: false, ...more });
  const chats = SIDEBAR_FOLDERS.flatMap((folder) => CHATS[folder].map((title, i) => chat(folder, title, title === "Coordinator" ? { orchestra: { role: "main", coordinator: true } } : { active: folder === STORE && i === 0 })));
  const threads = THREADS.map((title, i) => chat(MOBILE, title, { orchestra: { role: "worker", name: title, parentSession: idOf("Coordinator"), branch: null, base: null, isolation: "shared", adopted: true, ...(i > 12 ? { resolved: 1 } : {}) } }));
  put("session.openChats", [...chats, ...threads]);
  put("settings.lastFolder", STORE);
  put("settings.accountBySession", Object.fromEntries(chats.filter((c) => c.folder === STORE).map((c) => [c.sessionId, "work"])));
  put("sidebar.projectOrder", SIDEBAR_FOLDERS);
  put("sidebar.expanded", { [DESIGN]: false, [INFRA]: false });
  put("sidebar.coordinatorOpen", { [MOBILE]: scene() === "coordinator" });
  put("sidebar.single", scene() === "one" ? BILLING : null);
  put("sidebar.collapsed", false);
  const width = Number(new URLSearchParams(location.search).get("width"));
  if (width > 0) put("sidebar.width", width);
  else localStorage.removeItem("sidebar.width");
}

/** The slot each saved conversation was opened in, as `open_session` reports them. */
const slots: Record<string, string> = {};
export const sidebarSceneOpened = (sessionId: string, slot: string) => void (slots[sessionId] = slot);

/** The title a conversation is given is the one it was saved with. */
const titleOf = (sessionId: string) => [...Object.values(CHATS).flat(), ...THREADS].find((t) => idOf(t) === sessionId) ?? "Chat";
export const sidebarSceneTitle = (prompt: string) => [...Object.values(CHATS).flat(), ...THREADS].find((t) => prompt.includes(t)) ?? "New chat";

/** What an opened conversation holds: enough to name it, and to have something to read. */
export const sidebarSceneEvents = (sessionId: string): UiEvent[] => [
  { kind: "user_text", text: `${titleOf(sessionId)}: where were we?` },
  { kind: "assistant_text", parent: null, block_id: "scene", text: "The change is in and its tests pass. Next is the summary for the pull request, which I can write whenever you like." },
];

/** Opens the chats something goes on in, one by one as a click on their rows would, and plays it. Then back to the first. */
export async function playSidebarScene(send: (slot: string) => (event: UiEvent) => Promise<unknown>): Promise<void> {
  if (scene() === "quiet") return done();
  const until = async <T,>(find: () => T | null | undefined): Promise<T> => {
    for (let i = 0; i < 200; i++) {
      const found = find();
      if (found) return found;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error("the sidebar scene waited for something that didn't come");
  };
  // A row by its title, wherever it is (a folded project or coordinator is opened for it, and folded again after).
  const row = (title: string) => [...document.querySelectorAll<HTMLButtonElement>(".sidebar .sb-row")].find((r) => r.getAttribute("aria-label")?.startsWith(`${title}, `));
  const press = (label: string) => document.querySelector<HTMLButtonElement>(`.sidebar [aria-label="${label}"]`)?.click();
  const heading = (folder: string) => document.querySelector<HTMLButtonElement>(`.sidebar [data-reorder-id="${folder}"] .sb-header-toggle`);
  const first = CHATS[scene() === "one" ? BILLING : STORE][0];
  await until(() => row(first));
  const folded = heading(INFRA)?.getAttribute("aria-expanded") === "false";
  if (folded) heading(INFRA)?.click();
  press("Show the threads of Coordinator");
  for (const [title, state] of Object.entries(GOING)) {
    const found = scene() === "one" ? row(title) : await until(() => row(title));
    if (!found) continue;
    found.click();
    const to = send(await until(() => slots[idOf(title)]));
    await new Promise((r) => setTimeout(r, 60));
    if (state === "background") {
      await to({ kind: "background_tasks", tasks: [{ id: "b1", task_type: "shell", description: "Copying the cache" }] });
      continue;
    }
    await to({ kind: "user_text", text: "Go on, please." });
    if (state === "unread") setTimeout(() => void to({ kind: "turn_done", is_error: false, result: null, cost_usd: 0.02, duration_ms: 9000, auth_hint: false, denied: 0, context_window: 200_000 }), 2500);
    else await to({ kind: "tool_started", parent: null, tool_use_id: `${idOf(title)}-tool`, name: "Bash", summary: "npm test" });
    if (state === "waiting") await to({ kind: "permission_requested", request_id: `ask-${idOf(title)}`, tool_name: "Bash", input: { command: "npm test -- --run" } });
  }
  row(first)?.click();
  if (folded) heading(INFRA)?.click();
  if (scene() !== "coordinator") press("Fold the threads of Coordinator");
  // `&hidden`: put away once it is all set, as it needs the rows until then.
  if (new URLSearchParams(location.search).has("hidden")) document.querySelector<HTMLButtonElement>(".sidebar-toggle")?.click();
  setTimeout(done, 3200);
}

/** For whoever photographs it: the scene is set. */
function done() {
  document.documentElement.dataset.scene = "ready";
}
