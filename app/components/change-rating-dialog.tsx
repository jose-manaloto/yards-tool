"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { changeRatingAction, type ChangeRatingState } from "../actions";
import type { HistoryEntry, LevelOption } from "./rating-row";

/**
 * Changing someone's rating is a deliberate act, so it happens in a dialog
 * rather than inline: the current rating, the evidence behind it and the
 * reason being written are all on screen at the moment of the decision.
 *
 * Uses the native <dialog> element for focus trapping and Escape handling,
 * portalled to document.body — the trigger lives inside a table row, and a
 * <dialog> nested in <tbody> is invalid HTML and breaks hydration.
 *
 * Deliberately absent: any preview of what the change does to the team's
 * distribution. Showing "this moves you from 63% to 50%" while someone decides
 * invites rating to hit the number. The rules calculate after the fact; they
 * are not a target to aim at.
 */
export function ChangeRatingDialog({
  personName,
  ratingId,
  teamId,
  currentLevelId,
  currentLevelLabel,
  evidence,
  proposedBy,
  history,
  levels,
  onClose,
}: {
  personName: string;
  ratingId: string;
  teamId: string;
  currentLevelId: string;
  currentLevelLabel: string;
  evidence: string | null;
  proposedBy: string;
  history: HistoryEntry[];
  levels: LevelOption[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [mounted, setMounted] = useState(false);
  const [state, formAction, pending] = useActionState<ChangeRatingState, FormData>(
    changeRatingAction,
    {},
  );
  const [selected, setSelected] = useState(currentLevelId);
  const [reason, setReason] = useState("");

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (mounted) ref.current?.showModal();
  }, [mounted]);

  // Close on success, once the server has confirmed. Closing optimistically
  // would hide a refusal the person needs to see.
  useEffect(() => {
    if (state.ok) {
      const t = setTimeout(onClose, 900);
      return () => clearTimeout(t);
    }
  }, [state.ok, onClose]);

  const current = levels.find((l) => l.id === currentLevelId);
  const next = levels.find((l) => l.id === selected);
  const direction =
    current && next && next.ordinal !== current.ordinal
      ? next.ordinal > current.ordinal
        ? "up"
        : "down"
      : null;

  const unchanged = selected === currentLevelId;
  const reasonTooShort = reason.trim().length < 10;

  if (!mounted) return null;

  return createPortal(
    <dialog ref={ref} className="dialog" onClose={onClose}>
      <form action={formAction} className="dialog-body">
        <input type="hidden" name="ratingId" value={ratingId} />
        <input type="hidden" name="teamId" value={teamId} />

        <header className="dialog-head">
          <div>
            <p className="kicker">Change rating</p>
            <h2>{personName}</h2>
          </div>
          <button type="button" className="quiet-btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>

        <div className="dialog-current">
          <p className="note">
            Currently <strong>{currentLevelLabel}</strong>, proposed by {proposedBy}.
          </p>
          <p className="evidence">{evidence?.trim() || "No evidence written for this rating."}</p>
        </div>

        {history.length > 0 && (
          <details className="history">
            <summary>
              Already changed {history.length} {history.length === 1 ? "time" : "times"}
            </summary>
            <ol className="history-list">
              {history.map((h, i) => (
                <li key={i}>
                  <strong>{h.levelLabel}</strong> · {h.changedBy}
                  {h.reason && <span className="reason">“{h.reason}”</span>}
                </li>
              ))}
            </ol>
          </details>
        )}

        <label className="field">
          <span>New rating</span>
          <select
            name="toLevelId"
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
            required
            autoFocus
          >
            {[...levels].reverse().map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
                {l.id === currentLevelId ? " (current)" : ""}
              </option>
            ))}
          </select>
        </label>

        {direction && (
          <p className="note">
            Moving {currentLevelLabel} → <strong>{next!.label}</strong>, a step {direction}.
          </p>
        )}

        <label className="field">
          <span>
            Reason for the change <span className="req">required</span>
          </span>
          <textarea
            name="reason"
            rows={4}
            required
            minLength={10}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="What changed your view? Point at the work, not the distribution."
          />
          <span className="note">
            Kept with the rating permanently, and visible to this person's leaders.
          </span>
        </label>

        <footer className="dialog-actions">
          <button type="button" className="quiet-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" disabled={pending || unchanged || reasonTooShort}>
            {pending ? "Saving…" : "Save change"}
          </button>
          {state.error && <span className="form-error">{state.error}</span>}
          {state.ok && <span className="form-ok">{state.ok}</span>}
        </footer>
      </form>
    </dialog>,
    document.body,
  );
}
