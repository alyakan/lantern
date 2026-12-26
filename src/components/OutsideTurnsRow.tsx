import { useEffect, useState } from "react";
import { api } from "../api";
import type { OutsideTurns } from "../types";
import { SettingsRow } from "./SettingsRow";

/**
 * "Jobs outside Lantern take turns too". It edits files of the user's own, so it says which, and the Mac is asked how it
 * stands rather than the window remembering.
 */
export function OutsideTurnsRow({ heavyTurns }: { heavyTurns: boolean }) {
  const [status, setStatus] = useState<OutsideTurns | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let gone = false;
    api.outsideTurns().then(
      (now) => !gone && setStatus(now),
      (e) => !gone && setError(String(e)),
    );
    return () => {
      gone = true;
    };
  }, []);
  const change = async (ask: () => Promise<OutsideTurns>) => {
    setBusy(true);
    setError(null);
    try {
      setStatus(await ask());
    } catch (e) {
      setError(String(e));
      // It may have got part of the way: show how it stands now.
      await api.outsideTurns().then(setStatus, () => {});
    }
    setBusy(false);
  };
  const on = status?.on ?? false;
  return (
    <div className="settings-outside">
      <SettingsRow
        lead
        label="Jobs outside Lantern take turns too"
        control={<input type="checkbox" checked={on} disabled={!status || busy || (!heavyTurns && !on)} onChange={(e) => void change(() => api.setOutsideTurns(e.target.checked))} />}
        hint="Claude Code in the Claude app or a terminal, and GitHub runners, wait in the same line while Lantern is open."
      />
      {status && status.files.length > 0 && (
        <div className="settings-files">
          <span>{on ? "Lantern added lines to these files. Switching this off takes them out again." : "Switching this on adds lines to these files, and off takes them out again."}</span>
          <ul>
            {status.files.map((file) => (
              <li key={file}>{file}</li>
            ))}
          </ul>
        </div>
      )}
      {status && !on && status.runners.length > 0 && <div className="settings-files">GitHub runners stay out until you tick them, which you can once this is on.</div>}
      {on && status && status.runners.length > 0 && (
        <div className="settings-files">
          <span>Tick the GitHub runners whose jobs should wait too.</span>
          {status.runners.map((runner) => (
            <div key={runner.id} className="settings-runner">
              <label className="general-option">
                <input type="checkbox" checked={runner.ticked} disabled={busy || (!!runner.note && !runner.ticked)} onChange={(e) => void change(() => api.setOutsideRunner(runner.id, e.target.checked))} />
                <span>{runner.repo ? `${runner.name} · ${runner.repo}` : runner.name}</span>
              </label>
              {runner.note && <div>{runner.note}</div>}
            </div>
          ))}
        </div>
      )}
      {status && <div className="settings-files">Claude Code chats and runners already running join in once restarted.</div>}
      {on && !heavyTurns && <div className="settings-files">Nothing waits while “Heavy jobs take turns” is off.</div>}
      {status?.notes.map((note) => (
        <div key={note} className="settings-files">
          {note}
        </div>
      ))}
      {error && (
        <div className="settings-error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
