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
}

export interface PersonRow {
  personName: string;
  ratingId: string;
  currentLevelId: string;
  currentLevelLabel: string;
  isExceedingOrAbove: boolean;
  evidence: string | null;
  proposedBy: string;
  history: HistoryEntry[];
  canChange: boolean;
}

const THIN_EVIDENCE = 40;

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
              <p className="note">Proposed by {person.proposedBy}.</p>

              {person.history.length > 0 && (
                <ol className="history-list">
                  {person.history.map((h, i) => (
                    <li key={i}>
                      <strong>{h.levelLabel}</strong> · {h.changedBy}
                      {h.reason && <span className="reason">“{h.reason}”</span>}
                    </li>
                  ))}
                  <li>
                    <strong>{person.currentLevelLabel}</strong> · current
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
          levels={levels}
          onClose={() => setDialogOpen(false)}
        />
      )}
    </>
  );
}
