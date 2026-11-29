import { loadTeamForChange } from "@/lib/calibration";
import { RatingRow } from "./rating-row";

type TeamForChange = Awaited<ReturnType<typeof loadTeamForChange>>;

export function PeopleSection({ data }: { data: TeamForChange }) {
  const { people, levels, withheldCount, isOpen, team } = data;

  if (people.length === 0) {
    return (
      <section className="card">
        <h2>People</h2>
        <p className="note">
          {withheldCount > 0
            ? `${withheldCount} ${withheldCount === 1 ? "person is" : "people are"} not yours to see.`
            : "No ratings in this team for this cycle."}
        </p>
      </section>
    );
  }

  const levelOptions = levels.map((l) => ({
    id: l.id,
    key: l.key,
    label: l.label,
    ordinal: l.ordinal,
    isExceedingOrAbove: l.isExceedingOrAbove,
  }));

  return (
    <section className="people">
      <h2>People</h2>
      <p className="note" style={{ marginTop: -6 }}>
        {isOpen
          ? "Select a person to see their evidence and history, or to change their rating. Every change needs a written reason."
          : "This cycle is closed. Ratings can no longer be changed."}
      </p>

      <table className="people-table">
        <thead>
          <tr>
            <th scope="col">Person</th>
            <th scope="col">Rating</th>
            <th scope="col" className="col-evidence">
              Evidence
            </th>
            <th scope="col" className="col-changes">
              Changes
            </th>
            <th scope="col" className="col-action">
              <span className="visually-hidden">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {people.map((p) => (
            <RatingRow
              key={p.personId}
              teamId={team.id}
              levels={levelOptions}
              isOpen={isOpen}
              person={{
                personName: p.name,
                ratingId: p.current.id,
                currentLevelId: p.current.levelId,
                currentLevelLabel: p.current.level.label,
                isExceedingOrAbove: p.current.level.isExceedingOrAbove,
                evidence: p.current.evidence,
                proposedBy:
                  `${p.current.proposedBy.firstName} ${p.current.proposedBy.lastName ?? ""}`.trim(),
                currentReason: p.current.reason,
                currentAt: p.current.createdAt.toISOString(),
                history: p.history.map((h) => ({
                  levelLabel: h.level.label,
                  changedBy: `${h.proposedBy.firstName} ${h.proposedBy.lastName ?? ""}`.trim(),
                  reason: h.reason,
                  at: h.createdAt.toISOString(),
                })),
                canChange: p.canChange,
              }}
            />
          ))}
        </tbody>
      </table>

      {withheldCount > 0 && (
        <p className="note">
          {withheldCount} {withheldCount === 1 ? "person is" : "people are"} not shown, because
          their ratings are not yours to see.
        </p>
      )}
    </section>
  );
}
