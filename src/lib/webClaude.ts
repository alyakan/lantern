/** What waits for the user from web Claude: a claude.ai sign-in to Allow, or work to Run (see src-tauri/src/webclaude/store.rs Card). */
export type WebCard =
  | {
      kind: "connect";
      id: string;
      /** The name the client gave itself, which anyone could choose: the card asks for the code on the sign-in page instead. */
      client: string;
      at: number;
    }
  | {
      kind: "run";
      id: string;
      canvas: string;
      title: string;
      message: string;
      /** The project it runs in; null until the user picks one on the card. */
      folder: string | null;
      /** An answer to a chat's question, which goes back to that chat. */
      answer: boolean;
      chat_title: string | null;
      at: number;
    };

export interface WebConnection {
  id: string;
  client: string;
  created_at: number;
  last_used: number;
  expires: number;
}

export interface WebLink {
  canvas: string;
  title: string;
  folder: string;
}

/** Settings › Web Claude. */
export interface WebClaudeView {
  enabled: boolean;
  /**
   * How it really is, whatever the setting says: "starting" while it comes up (or is in trouble for a minute or so), "on" when it answers and
   * Tailscale has it on the internet, "down" when it still isn't (Lantern goes on trying), "gone" when the user closed it in
   * Tailscale (Lantern leaves it so until they try again), "closing" when it is off but its public address isn't closed yet
   * (Lantern goes on trying).
   */
  link: "off" | "starting" | "on" | "down" | "gone" | "closing";
  /** What to paste in claude.ai's Connectors, while it is up. */
  address: string | null;
  /** Why it isn't up (closing: why it couldn't be closed yet). */
  error: string | null;
  /** When the trouble began (ms); the same trouble keeps its time. */
  since: number | null;
  /** A new chat web Claude's work starts runs on Auto (else Ask). */
  new_chats_auto: boolean;
  /** Web Claude's work runs as soon as it arrives, with no Run card (one with no project to run in still waits for a pick). */
  auto_run: boolean;
  connections: WebConnection[];
  links: WebLink[];
}

/** The last part of a folder, for a card. */
export const folderName = (folder: string): string => folder.split("/").filter(Boolean).pop() ?? folder;

/** A canvas's claude.ai link, when it was named by one (to open it), else null. */
export const canvasLink = (canvas: string): string | null => (/^https:\/\/claude\.ai\//.test(canvas) ? canvas : null);

/** The first line of a message, cut for a row; the card shows the whole message under it. */
export function firstLine(text: string, max = 120): string {
  const line = text.split("\n").find((l) => l.trim()) ?? "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}
