import Link from "next/link";
import { EXCEEDING_PLUS_THRESHOLD } from "@/lib/rules";
import type { TeamNodeView } from "@/lib/calibration";

function pct(n: number) {
  return `${Math.round(n * 100)}%`;
}

/**
 * One team in the list. Clicking it expands the level breakdown in place —
 * the "why is it flagged" answer belongs next to the flag, not in a separate
 * section the reader has to go find.
 */
export function TeamCard({ team, cycleName }: { team: TeamNodeView; cycleName: string }) {
  if (team.view.suppressed) {
    // Still a link: the team page shows who is in the group, which is not the
    // sensitive part, and its lead needs a way to reach their own team. The
    // page withholds the distribution under the same rule that hid it here.
    return (
      <article className="team-row is-suppressed">
        <h3>
          <Link href={`/team/${team.id}`} style={{ color: "inherit" }}>
            {team.name}
          </Link>
          <span className="chip hidden-chip">Hidden</span>
        </h3>
        <span className="meta">
          {team.view.reason === "BELOW_MIN_SIZE"
            ? `Under ${team.view.minGroupSize} people`
            : team.view.reason === "CHILD_RESIDUAL"
              ? "Hidden so the small groups inside it cannot be worked out"
              : "Hidden so a smaller team cannot be worked out"}
        </span>
      </article>
    );
  }

  const d = team.view.distribution;
  const flagged = team.flag?.flagged ?? false;
  const subTeamCount = team.children.length;

  return (
    <details className={`team-row${flagged ? " flagged" : ""}`} open={flagged}>
      <summary>
        <h3>
          <Link href={`/team/${team.id}`} style={{ color: "inherit", textDecoration: "none" }}>
            {team.name}
          </Link>
          {/* No chip at all when the viewer may not know the flag status:
              "Within guide" asserts a status just as much as "Flagged" does. */}
          {team.flag &&
            (flagged ? (
              <span className="chip">
                {team.flag.triggered[0]?.ruleKey === "BELOW_OVER_THRESHOLD"
                  ? "Flagged · low"
                  : "Flagged · high"}
              </span>
            ) : (
              <span className="chip quiet">Within guide</span>
            ))}
          <span className="twisty">
            {flagged ? "Why" : "Breakdown"}
          </span>
        </h3>
        <span className="meta">
          {d.headcount} {d.headcount === 1 ? "person" : "people"}
          {subTeamCount > 0
            ? ` · ${subTeamCount} ${subTeamCount === 1 ? "squad" : "squads"}`
            : ""}
        </span>
        {/* The Exceeding+ bar is a measure against the guide, so it only
            appears for a viewer entitled to the guide. Everyone else gets the
            headcount above and the full level breakdown on expand. */}
        {team.flag && (
          <div className={`bar${flagged ? " hot" : ""}`}>
            <span>Exceeding+</span>
            <div className="t">
              <div
                className="f"
                style={{ width: `${Math.min(100, d.exceedingPlusShare * 100)}%` }}
              />
              <div className="mk" style={{ left: `${EXCEEDING_PLUS_THRESHOLD * 100}%` }} />
            </div>
            <span>
              {d.exceedingPlusCount} · {pct(d.exceedingPlusShare)}
            </span>
          </div>
        )}
      </summary>

      <div className="detail">
        {flagged &&
          team.flag?.triggered.map((t) => (
            <p className="note" key={t.ruleKey}>
              {pct(t.computedValue)} rated {t.label}, against a {pct(t.thresholdValue)} guide. That
              is a prompt to talk, not a quota — the numbers do not say any individual rating is
              wrong.
            </p>
          ))}

        <div className="bars">
          {d.counts
            .slice()
            .reverse()
            .map((c) => (
              <div key={c.level.key} className={`bar${c.level.isExceedingOrAbove ? " counted" : ""}`}>
                <span>{c.level.label}</span>
                <div className="t">
                  <div className="f" style={{ width: `${c.share * 100}%` }} />
                </div>
                <span>
                  {c.count} · {pct(c.share)}
                </span>
              </div>
            ))}
        </div>

        {team.ownHeadcount !== null && subTeamCount > 0 && (
          <p className="note">
            {d.headcount} people in total — {team.ownHeadcount} reporting directly, the rest across{" "}
            {subTeamCount} {subTeamCount === 1 ? "squad" : "squads"}.
          </p>
        )}

        {subTeamCount > 0 && (
          <div className="subteams">
            {team.children.map((child) => (
              <TeamCard key={child.id} team={child} cycleName={cycleName} />
            ))}
          </div>
        )}
      </div>
    </details>
  );
}
