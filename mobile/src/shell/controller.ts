/**
 * The app's one object: the connection to the Mac and the sync of what it says, with where the connection stands for the
 * screens. Outside React so it is tested alone; the screens read it through hooks (hooks.ts).
 */
import { Connection, type ConnectionState, type Discovery, type MacStore } from "../net/connection";
import type { Transport } from "../net/transport";
import { keypairFrom } from "../noise/noise";
import { fromBase64Url, readPairingLink, toBase64Url, type PairingOffer } from "../pairing";
import { Sync, type SyncDeps } from "../sync/sync";
import { LiveCards, type CardFactory } from "../liveActivity";
import { forgetLastKnown } from "../lastKnown";
import { forgetUsageHistory } from "../usageHistory";
import { forgetDrafts } from "../drafts";
import { forgetOutbox } from "../outbox";
import { forgetDeskLog } from "../deskLog";
import { forgetPins } from "../pins";
import { forgetPlaces } from "../view/stepPlace";
import { forgetPanels } from "../view/panelChoice";
import { forgetKeptPulls } from "../view/pullsKept";
import { Cache } from "../cache/cache";
import { MemoryCacheStore, type CacheStore } from "../cache/store";
import { forgetWorkSeen } from "../workBadge";
import { pushKeyStore } from "../platformPushKey";

export interface ControllerDeps {
  transport: Transport;
  store: MacStore;
  discovery?: Discovery;
  deviceName: string;
  appVersion: string;
  now?: () => number;
  sync?: SyncDeps;
  /** The lock-screen card's native side (tests give a fake; the app's own is used when this is left out). */
  liveFactory?: () => CardFactory | null;
  /** Where what was asked of the Mac is kept between launches (the app's files; memory when left out). */
  cacheStore?: CacheStore;
}

/** The Mac a pairing link names, as the confirmation says it. */
export interface Preview {
  macName: string;
  /** Where it will be dialed from the code (the first address; null when it has none). */
  host: string | null;
  offer: PairingOffer;
}

export class Controller {
  readonly sync: Sync;
  /** The card on the lock screen for the chat last messaged from this phone. */
  readonly liveCards: LiveCards;
  readonly connection: Connection;
  /** What the Mac answered, kept to show again at once (see cache/). */
  readonly cache: Cache;
  private state: ConnectionState = { kind: "connecting" };
  private listeners = new Set<() => void>();
  private readonly now: () => number;

  constructor(private readonly d: ControllerDeps) {
    this.now = d.now ?? Date.now;
    this.sync = new Sync(d.sync);
    this.cache = new Cache(d.cacheStore ?? new MemoryCacheStore(), this.now);
    // What was written offline and hadn't gone when the app last closed waits again.
    void this.sync.restoreHeld();
    this.liveCards = new LiveCards({ factory: d.liveFactory, tell: (state) => this.sync.liveActivity(state), now: d.now });
    this.sync.onSending = (id, slot, project) => void this.liveCards.begin(id, slot, project);
    this.sync.onSent = (id) => void this.liveCards.confirm(id);
    this.sync.onFailed = (id) => void this.liveCards.abandon(id);
    this.sync.onConnected = () => void this.liveCards.connected();
    // The summary card (a Mac that keeps one) follows the chats: looked at again whenever what decides it changes.
    this.sync.subscribe(() => this.lookAtCard());
    this.connection = new Connection({
      transport: d.transport,
      store: d.store,
      discovery: d.discovery,
      deviceName: d.deviceName,
      appVersion: d.appVersion,
      onPushed: this.sync.onPushed,
      onSession: this.sync.onSession,
      onStillUp: (session) => {
        this.sync.onStillUp(session);
        // A kept connection needs the same card reconciliation as a new one: Apple may have ended it while away.
        void this.liveCards.connected();
      },
      onState: (s) => this.setConnection(s),
    });
  }

  /** The app is in front: only then may it start a lock-screen card. */
  private foreground = true;
  /** What the summary card was last looked at for: a change in anything else is no reason to look again. */
  private lastWorld = "";

  private lookAtCard() {
    const world = {
      summary: this.state.kind === "connected" && this.sync.has("livesummary"),
      connected: this.state.kind === "connected",
      foreground: this.foreground,
      busy: this.sync.getState().chats.some((c) => c.status === "working" || c.status === "needs_you"),
    };
    const key = JSON.stringify(world);
    if (key === this.lastWorld) return;
    this.lastWorld = key;
    void this.liveCards.look(world);
  }

  /** The app came to the front, or went to the back. */
  setForeground(active: boolean) {
    this.foreground = active;
    // In front, the link is checked now and then; away, iOS suspends the app and a check would only find it asleep.
    this.connection.watch(active);
    this.lookAtCard();
  }

  /** Where the connection stands (the connection says so; the screens' tests do too). */
  setConnection(s: ConnectionState) {
    this.state = s;
    // No Mac kept (however it went): nothing kept of one may stay either.
    if (s.kind === "unpaired") void this.cache.clear();
    this.lookAtCard();
    if (s.kind === "connected") void this.loadDeviceId();
    for (const l of this.listeners) l();
  }

  private device: string | null = null;

  /** This phone's id on the Mac's list (the Mac names it from this phone's key), once it is known. */
  getDeviceId = () => this.device;

  private async loadDeviceId() {
    const m = await this.d.store.load();
    if (!m) return;
    const id = `phone-${toBase64Url(keypairFrom(fromBase64Url(m.deviceKey)).publicKey).slice(0, 12)}`;
    if (id === this.device) return;
    this.device = id;
    for (const l of this.listeners) l();
  }

  getConnection = () => this.state;

  subscribeConnection = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  /** Connects to the paired Mac (or says there is none). */
  start() {
    return this.connection.start();
  }

  /** The app went to the back (true), or came to the front: what it follows is let go of meanwhile (see Sync.setAway). */
  setAway(away: boolean) {
    this.sync.setAway(away);
  }

  /** The app came back to the foreground. */
  resume() {
    this.sync.setAway(false);
    this.connection.resume();
  }

  /** Dials an address typed in for the Mac, and keeps it. Resolves to why it was refused, or null. */
  useAddress(text: string) {
    return this.connection.useAddress(text);
  }

  /** What a scanned or pasted link would pair with, to confirm first; or why it can't. */
  preview(text: string): Preview | { error: string } {
    const offer = readPairingLink(text, this.now());
    if ("error" in offer) return offer;
    return { macName: offer.macName, host: offer.hosts[0] ?? null, offer };
  }

  /** Pairs with the Mac a link names. Resolves to why it didn't work, or null once it has. */
  async pair(text: string): Promise<string | null> {
    const p = this.preview(text);
    if ("error" in p) return p.error;
    try {
      await this.connection.pair(p.offer);
      // What was kept was the last Mac's: this one's mustn't show as its.
      void this.cache.clear();
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  }

  /** Forgets the Mac: this phone is unpaired (the Mac still lists it until it is removed there). */
  async unpair() {
    await this.connection.forget();
    this.sync.reset();
    // What this phone kept of that Mac (its chats' names, the usage, unsent drafts, the Desk's messages, pins, where Step by step chats were read) goes with it.
    void forgetLastKnown();
    void forgetUsageHistory();
    void forgetDrafts();
    void forgetOutbox();
    void forgetDeskLog();
    void forgetPins();
    forgetPlaces();
    forgetPanels();
    forgetKeptPulls();
    void this.cache.clear();
    void forgetWorkSeen();
    // The key for the words of notifications was for this Mac: it goes with the pairing.
    void pushKeyStore?.forget().catch(() => {});
  }
}
