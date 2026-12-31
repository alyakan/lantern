/**
 * The notes Lantern sends the lead when its agents do something ("[Lantern: agent "Login form" (w1) finished its turn. Its
 * closing message, quoted (…): "…"]") are written for the model. In the chat they read as what happened, in plain words,
 * for the person watching. Notes say "thread"; chats saved before that say "agent", and older ones "worker": all read.
 */

const secondsToWords = (secs: number) => (secs < 90 ? `${secs}s` : `${Math.round(secs / 60)} min`);
const AGENT = "(?:thread|agent|worker)";
/** What follows a closing message that was cut short: a pointer to read_thread for the rest. */
const CLIPPED = '(?: \\(clipped: [^)]*\\))?';

/** What a note says when it isn't one of these: nothing of the model's text, which is not for the person watching. */
export const UNKNOWN_NOTE = "Lantern passed an update to the lead.";

/** One note's inner text ("agent … finished …") as a sentence, or null when it isn't one Lantern writes. */
function friendly(inner: string): string | null {
  const at = (re: string, flags = "") => inner.match(new RegExp(re, flags));
  let m = at(`^${AGENT} "(.+?)" \\(\\w+\\) finished its turn( with an error)?\\. Its closing message, quoted \\([^)]*\\): "(.*)"${CLIPPED}$`, "s");
  if (m) return m[2] ? `${m[1]} hit an error: ${m[3]}` : `${m[1]} finished: ${m[3]}`;
  m = at(`^${AGENT} "(.+?)" \\(\\w+\\) asked the user with a card, and the user answered it; the answer went straight to the thread\\. Question → answer \\(quoted\\): "(.*)"$`, "s");
  if (m) return `You answered ${m[1]}: ${m[2]}`;
  m = at(`^${AGENT} "(.+?)" \\(\\w+\\) stopped unexpectedly\\.$`);
  if (m) return `${m[1]} stopped unexpectedly`;
  m = at(`^${AGENT} "(.+?)" \\(\\w+\\) has been waiting on the user for (\\d+)s to allow \\(quoted\\): "(.*)"\\. Only the user can answer it\\.$`, "s");
  if (m) return `${m[1]} has been waiting for you for ${secondsToWords(Number(m[2]))}: ${m[3]}`;
  m = at(`^the user messaged ${AGENT} "(.+?)" \\(\\w+\\) directly\\. They wrote \\(quoted\\): "(.*)"$`, "s");
  if (m) return `You messaged ${m[1]}: ${m[2]}`;
  m = at(`^the user closed ${AGENT} "(.+?)" \\(\\w+\\) and (.+)\\.$`, "s");
  if (m) return `You closed ${m[1]}: ${m[2]}`;
  m = at(`^the user started ${AGENT} "(.+?)" \\(\\w+\\) themselves, (.+?); you didn't start it\\. Its task, in the user's words \\(quoted\\): "(.*)"$`, "s");
  if (m) return `You started ${m[1]} yourself: ${m[3]}`;
  m = at("^the user approved the merge: (.+) is now merged into (.+)\\.$");
  if (m) return `You approved the merge: ${m[1]} is now in ${m[2]}`;
  m = at("^the user approved merging (.+?), but it conflicts with the main checkout in these files \\(names, quoted\\): \"(.*)\"\\. Nothing was merged\\.", "s");
  if (m) return `Merging ${m[1]} hit conflicts in ${m[2]}; nothing was merged`;
  m = at("^the user approved merging (.+?), but it changed since you proposed it, so nothing was merged", "s");
  if (m) return `You approved merging ${m[1]}, but it had changed since it was proposed; nothing was merged`;
  m = at("^the user declined to merge (.+) for now\\.$");
  if (m) return `You declined to merge ${m[1]} for now`;
  return null;
}

/** A note in a lead's chat, as it is drawn: a thread's report (it finished its turn) as a card, anything else as a line. */
export type NotePart = { kind: "report"; name: string; message: string; error: boolean } | { kind: "line"; text: string; /** The thread it is about, by the id it had. */ about?: { id: string; name: string } };

/** The notes in a message, each a thread's report or a line (see friendlyNotes). A message that is not a note is one line. */
export function noteParts(text: string): NotePart[] {
  if (!isNote(text)) return [{ kind: "line", text }];
  return text
    .trim()
    .split(/\n\n+/)
    .map((p): NotePart => {
      const inner = p.trim().slice("[Lantern: ".length, -1);
      const m = inner.match(new RegExp(`^${AGENT} "(.+?)" \\(\\w+\\) finished its turn( with an error)?\\. Its closing message, quoted \\([^)]*\\): "(.*)"${CLIPPED}$`, "s"));
      if (m) return { kind: "report", name: m[1], message: m[3], error: !!m[2] };
      const about = inner.match(new RegExp(`^[^"]*${AGENT} "(.+?)" \\((\\w+)\\)`));
      return { kind: "line", text: friendly(inner) ?? UNKNOWN_NOTE, ...(about ? { about: { id: about[2], name: about[1] } } : {}) };
    });
}

/** A start_thread step's thread: its name and branch, from the tool's answer ("Started thread w3 ("Login form") on branch …"). */
export function startedThread(output: string | null, summary: string): { name: string; branch: string | null; shared: boolean } | null {
  if (!output || !/^Started thread\b/.test(output)) return null;
  const name = output.match(/^Started thread \w+ \("(.+?)"\)/)?.[1] ?? summary;
  const branch = output.match(/ on branch (\S+?)(?: in |\.|$)/)?.[1] ?? null;
  // One with no worktree works in the chat's own folder (it only reads).
  return name ? { name, branch, shared: !/ in its own worktree| in a copy of one commit/.test(output) } : null;
}

/** Whether a message is made of Lantern's notes (and so is not something anyone typed). */
export function isNote(text: string): boolean {
  const paragraphs = text.trim().split(/\n\n+/);
  return paragraphs.length > 0 && paragraphs.every((p) => /^\[Lantern: .*\]$/s.test(p.trim()));
}

/** The notes in a message, one line each: what happened (an unfamiliar note is said as UNKNOWN_NOTE). A message that is not a note comes back as it is. */
export function friendlyNotes(text: string): string[] {
  if (!isNote(text)) return [text];
  return text
    .trim()
    .split(/\n\n+/)
    .map((p) => {
      const inner = p.trim().slice("[Lantern: ".length, -1);
      return friendly(inner) ?? UNKNOWN_NOTE;
    });
}
