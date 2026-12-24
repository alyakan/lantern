import { useEffect, useState } from "react";
import { api } from "../api";
import { lastSeen } from "../lib/remoteControl";
import { folderName, type WebClaudeView } from "../lib/webClaude";
import { SettingsHint } from "./SettingsRow";

const errText = (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : JSON.stringify(e));

/** How the connector really is, under its switch: what the backend found, never what the switch says. */
function LinkState({ view, trying, onRetry }: { view: WebClaudeView; trying: boolean; onRetry: () => void }) {
  if (view.link === "off") return null;
  if (view.link === "closing") {
    return (
      <div className="web-link" role="status">
        <span className={`node-dot ${view.error ? "held" : "working"}`} aria-hidden />
        <span className="web-link-text">
          {view.error ? "The public address couldn't be closed yet." : "Closing the public address…"}
          {view.error && <span className="settings-muted">{view.error}</span>}
          {view.error && <span className="settings-muted">Lantern no longer listens there, and keeps trying to close it.</span>}
        </span>
      </div>
    );
  }
  const stopped = view.link === "down" || view.link === "gone";
  const dot = view.link === "on" ? "idle" : stopped && !trying ? "failed" : "working";
  return (
    <div className="web-link" role="status">
      <span className={`node-dot ${dot}`} aria-hidden />
      <span className="web-link-text">
        {view.link === "on" ? "On. Claude on claude.ai can reach Lantern." : stopped ? "Claude can't reach Lantern." : "Starting…"}
        {view.link !== "on" && view.error && <span className="settings-muted">{view.error}</span>}
        {view.link === "down" && <span className="settings-muted">Lantern keeps trying on its own.</span>}
        {view.link === "gone" && <span className="settings-muted">Lantern leaves it off until you try again.</span>}
      </span>
      {stopped && (
        <button onClick={onRetry} disabled={trying}>
          {trying ? "Trying…" : "Try again"}
        </button>
      )}
    </div>
  );
}

/**
 * Settings › Web Claude: a connector claude.ai adds, so web Claude (where the designs are) can send work to Lantern's chats
 * and read what they did. Off until the user turns it on; nothing it sends runs until they tap Run.
 */
export function WebClaudeSettings({ now = Date.now }: { now?: () => number }) {
  const [view, setView] = useState<WebClaudeView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [trying, setTrying] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const refresh = () => api.webclaudeView().then(setView, (e) => setError(errText(e)));
    refresh();
    const unlisten = api.onWebclaudeChanged(refresh).catch(() => null);
    return () => {
      unlisten.then((f) => f?.());
    };
  }, []);

  const setEnabled = (on: boolean) => {
    setBusy(true);
    setError(null);
    api.webclaudeSetEnabled(on).then(
      (v) => {
        setView(v);
        setBusy(false);
      },
      (e) => {
        setError(errText(e));
        setBusy(false);
        void api.webclaudeView().then(setView, () => {});
      },
    );
  };
  const retry = () => {
    setTrying(true);
    setError(null);
    api
      .webclaudeRetry()
      .then(setView, (e) => setError(errText(e)))
      .finally(() => setTrying(false));
  };
  const copy = () => {
    if (!view?.address) return;
    navigator.clipboard.writeText(view.address).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      },
      (e) => setError(`Couldn't copy the address: ${errText(e)}`),
    );
  };
  const revoke = (id: string) =>
    api.webclaudeRevoke(id).then(
      () => api.webclaudeView().then(setView),
      (e) => setError(errText(e)),
    );
  const at = now();

  return (
    <>
      <div className="settings-head">
        <div>
          <h2 className="mode-guide-title">Web Claude</h2>
          <p className="mode-guide-summary">Let Claude on claude.ai, where you design, send work to Lantern's chats and read what they built. A chat here can leave web Claude questions and notes.</p>
          <SettingsHint>Everything web Claude sends waits for you to tap Run, on this Mac or your phone, unless you let it run on its own (below). Signing in from claude.ai waits for your Allow. A chat that works on web Claude's work is shared with it in full: every turn's last message, yours too, and the rest (steps, their output, diffs) when web Claude reads it. Your other chats stay private.</SettingsHint>
        </div>
      </div>
      {error && (
        <p className="settings-error" role="alert">
          {error}
        </p>
      )}
      {view && (
        <>
          <section className="general-section" aria-labelledby="web-on">
            <h3 id="web-on" className="general-title">
              Connector
            </h3>
            <label className="general-option">
              <input type="checkbox" checked={view.enabled} disabled={busy} onChange={(e) => setEnabled(e.target.checked)} />
              <span>{busy ? (view.enabled ? "Turning off…" : "Turning on…") : "Let web Claude reach Lantern"}</span>
            </label>
            {!busy && <LinkState view={view} trying={trying} onRetry={retry} />}
            <SettingsHint>On puts Lantern's connector on the internet with Tailscale Funnel, at this Mac's Tailscale name on port 443. Your other Tailscale serve and Funnel settings are left alone. Off takes it down again. It works only while this Mac is awake and Lantern is open.</SettingsHint>
          </section>
          {view.address && (
            <section className="general-section" aria-labelledby="web-add">
              <h3 id="web-add" className="general-title">
                Add it in claude.ai
              </h3>
              <div className="remote-pair-actions">
                <code className="web-address">{view.address}</code>
                <button onClick={copy}>{copied ? "Copied" : "Copy"}</button>
              </div>
              <SettingsHint>In claude.ai, open Settings › Connectors, choose Add custom connector, and paste this address. claude.ai then opens a sign-in page with a six-character code, and Lantern shows a card: type the code on it, then Allow.</SettingsHint>
            </section>
          )}
          <section className="general-section" aria-labelledby="web-run">
            <h3 id="web-run" className="general-title">
              Running
            </h3>
            <label className="general-option">
              <input type="checkbox" checked={view.auto_run} onChange={(e) => api.webclaudeSetAutoRun(e.target.checked).then(setView, (err) => setError(errText(err)))} />
              <span>Run web Claude's work as soon as it arrives</span>
            </label>
            <SettingsHint>On, nothing waits for your Run: what web Claude sends goes straight to its chat, or starts one. Work for a canvas with no project yet still waits for you to pick one. Web Claude can be steered by what it reads (a canvas, a pasted page), so on, whatever gets it to send work runs on this Mac unseen; with New chats on Auto below, the chat runs commands without asking too.</SettingsHint>
          </section>
          <section className="general-section" aria-labelledby="web-auto">
            <h3 id="web-auto" className="general-title">
              New chats
            </h3>
            <label className="general-option">
              <input type="checkbox" checked={view.new_chats_auto} onChange={(e) => api.webclaudeSetAuto(e.target.checked).then(setView, (err) => setError(errText(err)))} />
              <span>Start web Claude's chats on Auto</span>
            </label>
            <SettingsHint>When work for a canvas with no chat yet runs, Lantern starts one in its project, on Claude and the project's own Claude account (Settings › Accounts), whatever provider the project usually runs on. On Auto, a classifier approves most of what it does; off, it starts on Ask and asks you for each change. A chat already working on the canvas keeps its own setting.</SettingsHint>
          </section>
          <section className="general-section" aria-labelledby="web-connections">
            <h3 id="web-connections" className="general-title">
              Connected
            </h3>
            {view.connections.length === 0 ? (
              <span className="settings-muted">Nothing is connected.</span>
            ) : (
              <ul className="remote-devices">
                {view.connections.map((c) => (
                  <li key={c.id}>
                    <span>
                      {c.client}
                      <span className="settings-muted"> {lastSeen(c.last_used, at)}</span>
                    </span>
                    <button aria-label={`Disconnect ${c.client}`} onClick={() => revoke(c.id)}>
                      Disconnect
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <span className="settings-muted">A connection ends after 30 days without use. Disconnect ends it at once: claude.ai has to sign in again.</span>
          </section>
          {view.links.length > 0 && (
            <section className="general-section" aria-labelledby="web-links">
              <h3 id="web-links" className="general-title">
                Canvases and their projects
              </h3>
              <ul className="remote-devices">
                {view.links.map((l) => (
                  <li key={l.canvas}>
                    <span title={l.canvas}>
                      {l.title}
                      <span className="settings-muted"> → {folderName(l.folder)}</span>
                    </span>
                  </li>
                ))}
              </ul>
              <SettingsHint>Remembered from the first Run of each canvas. A card can pick another project, which then takes its place.</SettingsHint>
            </section>
          )}
        </>
      )}
    </>
  );
}
