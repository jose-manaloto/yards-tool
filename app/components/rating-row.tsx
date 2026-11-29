"use client";

import { useState } from "react";
import { ChangeRatingDialog } from "./change-rating-dialog";

export interface LevelOption {
  id: string;
  key: string;
  label: string;
  ordinal: number;
  isExceedingOrAbove: boolean;
}

export interface HistoryEntry {
  levelLabel: string;
  changedBy: string;
  reason: string | null;
  /** ISO string; formatted in the browser so it reads in the viewer's locale. */
  at: string;
}

export interface PersonRow {
  personName: string;
  ratingId: string;
  currentLevelId: string;
  currentLevelLabel: string;
  isExceedingOrAbove: boolean;
  evidence: string | null;
  proposedBy: string;
  /** Superseded rows, oldest first. */
  history: HistoryEntry[];
  /**
   * The reason written when the current rating was set. Null on an original
   * proposal — a reason is only required once a rating supersedes another.
   */
  currentReason: string | null;
  currentAt: string;
  canChange: boolean;
}

const THIN_EVIDENCE = 40;

/**
 * Reasons are displayed in quotes. Strip any the author already typed, so a
 * pasted quotation does not render as ““like this””.
 */
export function unquote(text: string) {
  return text.trim().replace(/^["“”']+|["“”']+$/g, "").trim();
}

/** Dates are absolute, not relative: "3 days ago" is useless in an audit trail. */
export function formatDate(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * One person as a table row. Expanding shows the evidence and history in
 * place; changing the rating opens a dialog, because it is a deliberate act
 * and not an inline edit.
 */
export function RatingRow({
  person,
  teamId,
  levels,
  isOpen,
}: {
  person: PersonRow;
  teamId: string;
  levels: LevelOption[];
  isOpen: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);

  const evidenceLength = person.evidence?.trim().length ?? 0;
  const thinEvidence = evidenceLength < THIN_EVIDENCE;

  return (
    <>
      <tr className={expanded ? "is-expanded" : undefined}>
        <td>
          <button
            type="button"
            className="row-toggle"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
          >
            <span className="caret" aria-hidden="true">
              {expanded ? "▾" : "▸"}
            </span>
            {person.personName}
          </button>
        </td>
        <td>
          <span className={person.isExceedingOrAbove ? "level counted" : "level"}>
            {person.currentLevelLabel}
          </span>
        </td>
        <td className="col-evidence">
          {evidenceLength === 0 ? (
            <span className="evidence-flag">None</span>
          ) : thinEvidence ? (
            <span className="evidence-flag">Short</span>
          ) : (
            <span className="note">Written</span>
          )}
        </td>
        <td className="col-changes">
          {person.history.length > 0 ? (
            <span className="note">
              {person.history.length} {person.history.length === 1 ? "change" : "changes"}
            </span>
          ) : (
            <span className="note dim">—</span>
          )}
        </td>
        <td className="col-action">
          {person.canChange && isOpen && (
            <button type="button" className="quiet-btn" onClick={() => setDialogOpen(true)}>
              Change
            </button>
          )}
        </td>
      </tr>

      {expanded && (
        <tr className="detail-row">
          <td colSpan={5}>
            <div className="person-detail">
              <p className="evidence">
                {person.evidence?.trim() || "No evidence written for this rating."}
              </p>
              <p className="note">
                {person.history.length > 0 ? "Changed" : "Proposed"} by {person.proposedBy} ·{" "}
                {formatDate(person.currentAt)}
              </p>

              {person.currentReason && (
                <div className="current-reason">
                  <p className="kicker">Reason for the current rating</p>
                  <p>{unquote(person.currentReason)}</p>
                </div>
              )}

              {person.history.length > 0 && (
                <ol className="history-list">
                  {person.history.map((h, i) => (
                    <li key={i}>
                      <strong>{h.levelLabel}</strong> · {h.changedBy}{" "}
                      <span className="when">{formatDate(h.at)}</span>
                      {h.reason && <span className="reason">“{unquote(h.reason)}”</span>}
                    </li>
                  ))}
                  <li>
                    <strong>{person.currentLevelLabel}</strong> · {person.proposedBy} · current{" "}
                    <span className="when">{formatDate(person.currentAt)}</span>
                    {person.currentReason && (
                      <span className="reason">“{unquote(person.currentReason)}”</span>
                    )}
                  </li>
                </ol>
              )}

              {!person.canChange && (
                <p className="note">You can see this rating but not change it.</p>
              )}
            </div>
          </td>
        </tr>
      )}

      {dialogOpen && (
        <ChangeRatingDialog
          personName={person.personName}
          ratingId={person.ratingId}
          teamId={teamId}
          currentLevelId={person.currentLevelId}
          currentLevelLabel={person.currentLevelLabel}
          evidence={person.evidence}
          proposedBy={person.proposedBy}
          history={person.history}
          currentReason={person.currentReason}
          currentAt={person.currentAt}
          levels={levels}
          onClose={() => setDialogOpen(false)}
        />
      )}
    </>
  );
}
