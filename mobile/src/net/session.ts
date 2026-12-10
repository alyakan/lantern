/**
 * Talking to a Mac once a transport link is open: the handshake and hello (see the Mac's gateway.rs), then requests
 * matched to their answers by id, and everything else the Mac sends (events, resets, the chat list) handed on.
 */
import type { ClientMessage } from "../protocol/generated/ClientMessage";
import type { Request } from "../protocol/generated/Request";
import type { ServerMessage } from "../protocol/generated/ServerMessage";
import { Channel } from "../noise/channel";
import { CONNECT, Handshake, PAIR, type Keypair } from "../noise/noise";
import { utf8Decode, utf8Encode } from "../platform/utf8";
import type { Link } from "./transport";

export const PROTOCOL_VERSION = 1;
/** How long the Mac has for each step of the handshake, and for each answer. */
export const STEP_WAIT = 10_000;
export const ANSWER_WAIT = 15_000;
/** What a request that carries photos has: they are megabytes to get across, perhaps over a mobile connection. */
export const UPLOAD_WAIT = 120_000;

export type Welcome = Extract<ServerMessage, { type: "welcome" }>;

/** The Mac speaks another version of the protocol: which side needs updating. */
export class ProtocolMismatch extends Error {
  constructor(readonly theirs: number) {
    super(theirs > PROTOCOL_VERSION ? "Your Mac's Lantern is newer than this app. Update the app." : "Your Mac's Lantern is older than this app. Update Lantern on your Mac.");
  }
}

/** The Mac closed the link, or went quiet, during the handshake. */
export class NoAnswer extends Error {}

/** The Mac hung up on the pairing code: it was used, expired or wrong, which another address of the Mac won't change. */
export class Refused extends Error {}

/** A request on an open connection got no answer in its time (an answer that is an error is not this). */
export class NoReply extends Error {}

/** A request that couldn't reach the Mac at all: the connection was gone, or closed while it waited. Never an answer from the Mac. */
export class LinkLost extends Error {}

function sendMessage(link: Link, channel: Channel, msg: ClientMessage) {
  for (const frame of channel.seal(utf8Encode(JSON.stringify(msg)))) link.send(frame);
}

/** The Mac's next whole message (null: the link closed or went quiet for `waitMs`). `heard` is told of each frame on the way that
 * the channel opened (one the Mac sealed, not anything that came down the wire). */
async function nextMessage(link: Link, channel: Channel, waitMs?: number, heard?: () => void): Promise<ServerMessage | null> {
  for (;;) {
    const frame = await link.next(waitMs);
    if (!frame) return null;
    const plain = channel.open(frame);
    heard?.();
    if (plain) return JSON.parse(utf8Decode(plain)) as ServerMessage;
  }
}

const NOT_TAKEN = "Your Mac didn't take this code. Show a new one on your Mac and try again.";

export interface HandshakeOptions {
  /** Pairing: the QR code's secret. Connecting again: none. */
  secret?: Uint8Array;
  deviceName: string;
  appVersion: string;
  /** Tests only: the ephemeral key, to replay a recorded handshake. */
  fixedEphemeral?: Uint8Array;
}

/**
 * What this app can read beyond protocol 1, said in its hello: a Mac sends it nothing it doesn't list ("extras": commands, plan,
 * usage; "single": the Mac's One project).
 */
export const PHONE_FEATURES = ["extras", "desk", "single", "provider_usage", "work", "webclaude"];

/** Runs the handshake over `link` and says hello: the open channel and the Mac's welcome. Throws on any failure. */
export async function comeIn(link: Link, device: Keypair, macKey: Uint8Array, o: HandshakeOptions): Promise<{ channel: Channel; welcome: Welcome }> {
  const hs = o.secret ? Handshake.pair(device, macKey, o.secret, o.fixedEphemeral ?? null) : Handshake.connect(device, macKey, o.fixedEphemeral ?? null);
  link.send(Uint8Array.of(o.secret ? PAIR : CONNECT));
  link.send(hs.write());
  const second = await link.next(STEP_WAIT);
  // A Mac with no code on screen (or one already used) closes right away; one that is asleep says nothing.
  if (!second) {
    if (o.secret) throw new (link.isClosed ? Refused : NoAnswer)(NOT_TAKEN);
    throw new NoAnswer("Your Mac didn't answer.");
  }
  hs.read(second);
  link.send(hs.write());
  const { send, receive } = hs.finish();
  const channel = new Channel(send, receive);
  sendMessage(link, channel, { type: "hello", protocol: PROTOCOL_VERSION, app_version: o.appVersion, device_name: o.deviceName, features: PHONE_FEATURES });
  const welcome = await nextMessage(link, channel, STEP_WAIT);
  if (!welcome || welcome.type !== "welcome") {
    if (o.secret) throw new (link.isClosed ? Refused : NoAnswer)(NOT_TAKEN);
    throw new NoAnswer("Your Mac didn't let this phone in. Pair it again.");
  }
  if (welcome.protocol !== PROTOCOL_VERSION) throw new ProtocolMismatch(welcome.protocol);
  return { channel, welcome };
}

/** A Mac's message that isn't an answer: events, resets and the chat list. */
export type Pushed = Exclude<ServerMessage, { type: "response" } | { type: "welcome" }>;

/** An open connection: ask the Mac things, and hear what it pushes. */
export class Session {
  private nextId = 1;
  private answers = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  readonly done: Promise<void>;
  private closed = false;
  /** Told when anything comes from the Mac (see `alive`). */
  private hearing = new Set<() => void>();

  constructor(
    private readonly link: Link,
    private readonly channel: Channel,
    readonly welcome: Welcome,
    private readonly onPushed: (msg: Pushed) => void,
  ) {
    this.done = this.read();
  }

  /** Asks the Mac; resolves to its answer, rejects with its error (in words for the user). */
  ask<T = unknown>(request: Request, wait: number = ANSWER_WAIT): Promise<T> {
    // A connection that is gone answers at once, not after the wait for an answer that can't come.
    if (this.closed) return Promise.reject(new LinkLost("The connection to your Mac closed."));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.answers.delete(id);
        reject(new NoReply("Your Mac didn't answer in time."));
      }, wait);
      this.answers.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      try {
        sendMessage(this.link, this.channel, { type: "request", id, request });
      } catch (e) {
        clearTimeout(timer);
        this.answers.delete(id);
        reject(new LinkLost((e as Error)?.message || "The connection to your Mac closed."));
      }
    });
  }

  /**
   * Whether the Mac is still there: true once it answers something small, false when nothing comes from it for `wait`. A big
   * catch-up can hold the answer up on a slow link, so each frame of it gives the Mac `wait` more, up to `most` in all. Frames
   * alone don't make it true: a phone back from sleep may be handed a few that were on their way before the link died.
   */
  alive(wait: number, most: number = ANSWER_WAIT): Promise<boolean> {
    return new Promise((resolve) => {
      let timer = setTimeout(() => settle(false), wait);
      const heard = () => {
        clearTimeout(timer);
        timer = setTimeout(() => settle(false), wait);
      };
      const settle = (up: boolean) => {
        clearTimeout(timer);
        this.hearing.delete(heard);
        resolve(up);
      };
      this.hearing.add(heard);
      // An answer that is an error is still an answer. Nothing back, or a link that couldn't carry the question, is not: a
      // connection that only looks open (its socket died while the app was away) is dialled again, not kept and trusted.
      this.ask({ op: "list_waiting" }, most).then(
        () => settle(true),
        (e) => settle(!(e instanceof NoReply || e instanceof LinkLost)),
      );
    });
  }

  /** Whether the connection is still open (it closes for good, never opening again). */
  get isOpen() {
    return !this.closed;
  }

  close() {
    this.link.close();
  }

  private async read() {
    try {
      for (;;) {
        const msg = await nextMessage(this.link, this.channel, undefined, () => this.hearing.forEach((f) => f()));
        if (!msg) break;
        if (msg.type === "response") {
          const waiting = this.answers.get(msg.id);
          if (!waiting) continue;
          this.answers.delete(msg.id);
          clearTimeout(waiting.timer);
          if (msg.error) waiting.reject(new Error(msg.error));
          else waiting.resolve(msg.ok ?? null);
        } else if (msg.type !== "welcome") {
          this.onPushed(msg);
        }
      }
    } catch {
      // A frame that didn't open: the channel is closed, and so is the link.
    } finally {
      this.closed = true;
      this.link.close();
      for (const [, w] of this.answers) {
        clearTimeout(w.timer);
        w.reject(new LinkLost("The connection to your Mac closed."));
      }
      this.answers.clear();
    }
  }
}
