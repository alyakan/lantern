import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { clock, confirmLine, githubLink, needsTag, nextAfter, nextHeadline, proposalButton, runDoneTitle, runTitle, shipChoices, STATE_WORD, whyLine } from "../lib/release";
import type { ShipCard as Card, ShipProposal, ShipRunCard } from "../types";
import { ExternalLink } from "./ExternalLink";
import { ChevronIcon } from "./icons";

/** How often the card reads git and GitHub again while it is on screen (the Mac also says when a run moves). */
const POLL_MS = 60_000;
/** While CI builds the draft, a little faster: the card is waiting for it. */
const BUILDING_POLL_MS = 20_000;

/**
 * The project's Ship card: what is on main since the last release, what needs the Mac and the phone, the draft CI built, and
 * the buttons that run a release without a Claude turn. Reads the card when it opens, when the Mac says a run moved, and
 * every minute; a slower read never lands over a newer one.
 */
export function useShip(folder: string) {
  const [card, setCard] = useState<{ folder: string; card: Card } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const running = useRef(false);
  const load = useCallback(() => {
    const mine = ++latest.current;
    api.shipCard(folder).then(
      (c) => {
        if (latest.current !== mine) return;
        running.current = c.run?.view.state === "running";
        setCard({ folder, card: c });
        setError(null);
      },
      (e) => latest.current === mine && setError(String(e)),
    );
  }, [folder]);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    // Outside the app (tests, a browser) there are no events to listen to.
    const unlisten = api
      .onShipChanged(() => {
        // A run moved: ask for the run alone (cheap). When it ends, read everything again (the numbers and the draft changed).
        const was = running.current;
        api.shipRun(folder).then(
          (run) => {
            running.current = run?.view.state === "running";
            setCard((c) => (c && c.folder === folder ? { folder, card: { ...c.card, run } } : c));
            if (was && !running.current) load();
            else if (!run && !was) load();
          },
          () => {},
        );
      })
      .catch(() => null);
    return () => {
      unlisten.then((f) => f?.());
    };
  }, [folder, load]);
  const building = card?.card.status?.draft.state === "building";
  useEffect(() => {
    const t = setInterval(load, building ? BUILDING_POLL_MS : POLL_MS);
    window.addEventListener("focus", load);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", load);
    };
  }, [load, building]);
  return { card: card?.folder === folder ? card.card : null, error, reload: load };
}

function Dot({ state }: { state: string }) {
  return (
    <span className={`rel-dot rel-dot-${state}`} aria-hidden>
      {state === "done" ? "✓" : state === "failed" ? "!" : ""}
    </span>
  );
}

function Steps({ run }: { run: ShipRunCard }) {
  return (
    <ul className="rel-steps">
      {run.view.steps.map((s) => (
        <li key={s.id} className={`rel-step rel-step-${s.state}`}>
          <Dot state={s.state} />
          <div className="rel-step-main">
            <span className="rel-step-label">{s.label}</span>
            <span className="rel-sr"> ({STATE_WORD[s.state]})</span>
            {s.error && <div className="rel-step-error">{s.error}</div>}
            {(s.state === "running" || s.state === "failed") && s.tail.length > 0 && (
              <pre className="rel-tail" aria-label="What it printed">
                {s.tail.join("\n")}
              </pre>
            )}
          </div>
          {(s.state === "done" || s.state === "failed") && <span className="rel-time">{clock(s.secs)}</span>}
        </li>
      ))}
    </ul>
  );
}

/** The exact commands a proposal will run, with their values filled in. */
function Commands({ proposal }: { proposal: ShipProposal }) {
  return (
    <ol className="rel-cmds">
      {proposal.steps.map((s, i) => (
        <li key={i}>
          <span className="rel-cmd-label">{s.label}</span>
          <code className="rel-cmd">{s.command}</code>
        </li>
      ))}
    </ol>
  );
}

function Confirm({ proposal, prev, busy, onGo, onCancel }: { proposal: ShipProposal; prev: string | null; busy: boolean; onGo: () => void; onCancel: () => void }) {
  return (
    <div className="rel-confirm" role="group" aria-label="Confirm">
      <div className="rel-confirm-line">{confirmLine(proposal, prev)}</div>
      <Commands proposal={proposal} />
      <div className="rel-row">
        <button className="rel-btn primary" disabled={busy} onClick={onGo}>
          {busy ? "Starting…" : proposal.action === "ship" ? "Start" : proposalButton(proposal)}
        </button>
        <button className="rel-btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function Trust({ card, folder, onDone }: { card: Card; folder: string; onDone: () => void }) {
  const [open, setOpen] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const recipe = card.recipe!;
  return (
    <section className="rel-card" aria-label="Releases">
      <div className="rel-eyebrow">Releases · {recipe.title}</div>
      <div className="rel-title">This project has a release recipe</div>
      <div className="rel-meta">Read what it runs. Lantern runs only these commands, and only the ones for the release you pick. Trust it to see the Ship card. If the file changes, Lantern asks again.</div>
      <button className="rel-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronIcon up={open} /> The commands
      </button>
      {open && (
        <ul className="rel-recipe">
          {recipe.commands.map((c) => (
            <li key={`${c.group}-${c.id}`}>
              <span className="rel-cmd-label">
                {c.label} <span className="rel-tag">{c.group}</span>
              </span>
              <code className="rel-cmd">{c.command}</code>
            </li>
          ))}
        </ul>
      )}
      {error && <div className="rel-error">{error}</div>}
      <div className="rel-row">
        <button
          className="rel-btn primary"
          onClick={() =>
            api.shipTrust(folder, recipe.hash).then(onDone, (e) => setError(String(e)))
          }
        >
          Trust this recipe
        </button>
        <span className="rel-meta rel-hash">{recipe.hash.slice(0, 12)}</span>
      </div>
    </section>
  );
}

export function ShipCard({ folder }: { folder: string }) {
  const { card, error, reload } = useShip(folder);
  const [confirming, setConfirming] = useState<ShipProposal | null>(null);
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const running = card?.run?.view.state === "running";
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [running]);
  void tick;

  if (!card) return error ? <section className="rel-card rel-quiet" aria-label="Releases"><div className="rel-meta">Releases: {error}</div></section> : null;
  if (card.recipeError) return <section className="rel-card rel-quiet" aria-label="Releases"><div className="rel-error">The release recipe has a problem: {card.recipeError}</div></section>;
  if (!card.recipe) return null;
  if (!card.recipe.trusted) return <Trust card={card} folder={folder} onDone={reload} />;

  const status = card.status;
  const run = card.run;
  const go = (p: ShipProposal) => {
    setStarting(true);
    setProblem(null);
    api
      .shipPrepare(folder, p.token)
      .then((nonce) => api.shipStart(folder, p.action, p.which, p.token, nonce))
      .then(
        () => setConfirming(null),
        (e) => {
          setProblem(String(e));
          setConfirming(null);
          reload();
        },
      )
      .finally(() => setStarting(false));
  };

  if (run) {
    const live = run.view.state === "running";
    const elapsed = Math.floor(Date.now() / 1000) - run.started;
    const next = nextAfter(run, card);
    const proposals = next.map((a) => (a === "publish" ? card.publish : card.install)).filter((p): p is ShipProposal => !!p);
    return (
      <section className={`rel-card rel-run rel-run-${run.view.state}`} aria-label="Releases">
        <div className="rel-row">
          <div className="rel-title">{live ? runTitle(run) : run.view.state === "done" ? runDoneTitle(run) : run.view.state === "stopped" ? "Stopped" : `${runTitle(run)} stopped on a problem`}</div>
          <span className="rel-sp" />
          {live && <span className="rel-tag warn" title="Other releases are refused while this runs">Releases locked · {clock(elapsed)}</span>}
        </div>
        <Steps run={run} />
        {run.view.error && <div className="rel-error">{run.view.error}</div>}
        {live ? (
          <div className="rel-lock">
            <span>Another chat or window that tries to release is told this one is running.</span>
            <span className="rel-sp" />
            <button className="rel-btn small" onClick={() => void api.shipStop(folder)}>
              Stop
            </button>
          </div>
        ) : (
          <>
            {confirming ? (
              <Confirm proposal={confirming} prev={status?.previous ?? null} busy={starting} onGo={() => go(confirming)} onCancel={() => setConfirming(null)} />
            ) : (
              <div className="rel-row rel-actions">
                {proposals.map((p, i) => (
                  <button key={p.action} className={`rel-btn${i === 0 ? " primary" : ""}`} disabled={!!card.busy} onClick={() => setConfirming(p)}>
                    {proposalButton(p)}
                  </button>
                ))}
                <span className="rel-sp" />
                <button className="rel-btn small" onClick={() => void api.shipDismiss(folder)}>
                  Dismiss
                </button>
              </div>
            )}
            {run.view.state === "done" && run.action === "ship" && run.which !== "phone" && !card.publish && <div className="rel-meta">The draft is not shown as ready yet: Publish appears when it is.</div>}
            {problem && <div className="rel-error">{problem}</div>}
          </>
        )}
      </section>
    );
  }

  if (!status) return null;
  const choices = shipChoices(card);
  const nothing = status.changes.length === 0;
  const tag = needsTag(status.needs);
  const shown = status.changes.slice(0, 8);
  return (
    <section className="rel-card" aria-label="Releases">
      <div className="rel-row">
        <div>
          <div className="rel-eyebrow">Next release · {status.title}</div>
          <div className="rel-title">{nothing ? "Nothing new since the last release" : nextHeadline(status)}</div>
        </div>
        <span className="rel-sp" />
        {status.needs.mac && <DraftTag draft={status.draft} />}
      </div>
      {!nothing && (
        <ul className="rel-changes" aria-label="What changed">
          {shown.map((c) => (
            <li key={c.sha}>
              <span className="rel-kind">{c.kind}</span>
              <span className="rel-change-title">{c.title}</span>
              <span className="rel-sp" />
              {needsTag(c.needs) && <span className={`rel-tag${c.needs.mac && c.needs.phone ? " warn" : ""}`}>{needsTag(c.needs)}</span>}
            </li>
          ))}
          {(status.changes.length > shown.length || status.moreChanges) && <li className="rel-more">and {status.changes.length - shown.length}{status.moreChanges ? "+" : ""} more</li>}
        </ul>
      )}
      <div className="rel-meta">
        {nothing ? null : `${whyLine(status) ?? ""} `}
        Installed: {card.installed.version}
        {card.installed.dev ? " (a dev build: its version is the repository's, not a release)" : ""} · Published: {status.published ?? "none"}
        {tag && status.needs.phone && status.buildFromTags ? " · The TestFlight number is from tags until you trust this recipe." : ""}
      </div>
      {status.draft.state === "failed" && (
        <div className="rel-error">
          {status.draft.note} {githubLink(status.draft.url) && <ExternalLink href={status.draft.url!}>See the run</ExternalLink>}
        </div>
      )}
      {status.draft.state === "building" && status.draft.note && (
        <div className="rel-meta">
          {status.draft.note} {githubLink(status.draft.url) && <ExternalLink href={status.draft.url!}>See the run</ExternalLink>}
        </div>
      )}
      {card.busy && <div className="rel-error">{card.busy}</div>}
      {status.problems.map((p, i) => (
        <div key={i} className="rel-note">
          {p}
        </div>
      ))}
      {problem && <div className="rel-error">{problem}</div>}
      {confirming ? (
        <Confirm proposal={confirming} prev={status.previous} busy={starting} onGo={() => go(confirming)} onCancel={() => setConfirming(null)} />
      ) : (
        <div className="rel-row rel-actions">
          {choices.map(({ proposal, primary }) => (
            <button key={proposal.which} className={`rel-btn${primary ? " primary" : ""}`} disabled={!!card.busy} onClick={() => setConfirming(proposal)}>
              {proposalButton(proposal)}
            </button>
          ))}
          {card.publish && (
            <button className="rel-btn" disabled={!!card.busy} onClick={() => setConfirming(card.publish)}>
              Publish
            </button>
          )}
          {card.install && (
            <button className="rel-btn" disabled={!!card.busy} onClick={() => setConfirming(card.install)}>
              Install &amp; restart
            </button>
          )}
        </div>
      )}
      {card.rollback && !confirming && (
        <div className="rel-releases">
          <span>
            Published {status.published}
            {card.installed.version === status.published ? " · installed" : ""}
          </span>
          <span className="rel-sp" />
          <button className="rel-btn small" disabled={!!card.busy} onClick={() => setConfirming(card.rollback)}>
            {proposalButton(card.rollback)}
          </button>
        </div>
      )}
    </section>
  );
}

function DraftTag({ draft }: { draft: NonNullable<Card["status"]>["draft"] }) {
  const word = draft.state === "ready" ? "Draft built ✓" : draft.state === "building" ? "Draft building…" : draft.state === "failed" ? "Draft failed" : "No draft yet";
  const tone = draft.state === "ready" ? "ok" : draft.state === "failed" ? "bad" : "warn";
  const link = githubLink(draft.url);
  return link ? (
    <ExternalLink className={`rel-tag ${tone}`} href={link} title={draft.note}>
      {word}
    </ExternalLink>
  ) : (
    <span className={`rel-tag ${tone}`} title={draft.note}>
      {word}
    </span>
  );
}
