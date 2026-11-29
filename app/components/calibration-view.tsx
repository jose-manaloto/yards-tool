import Link from "next/link";
import { loadTeamTreeView } from "@/lib/calibration";
import { EXCEEDING_PLUS_THRESHOLD } from "@/lib/rules";
import { Sidebar } from "./sidebar";
import { TeamCard } from "./team-card";

type View = Awaited<ReturnType<typeof loadTeamTreeView>>;

function pct(n: number) {
  return `${Math.round(n * 100)}%`;
}

function countFlagged(teams: View["children"]): number {
  return teams.reduce(
    (sum, t) => sum + (t.flag?.flagged ? 1 : 0) + countFlagged(t.children),
    0,
  );
}

export function CalibrationView({
  view,
  navRoot,
  people,
  assistant,
}: {
  view: View;
  navRoot: View;
  /** Rendered when the viewer may act on individuals in this team. */
  people?: React.ReactNode;
  /** The assistant's brief. Absent for groups too small to summarise. */
  assistant?: React.ReactNode;
}) {
  const flaggedCount = countFlagged(view.children);
  const thresholdPct = pct(EXCEEDING_PLUS_THRESHOLD);
  const kindLabel =
    view.root.kind === "DEPARTMENT" ? "department" : view.root.kind === "COMPANY" ? "company" : "team";

  return (
    <div className="shell">
      <Sidebar
        cycleName={view.cycle.name}
        rootId={navRoot.root.id}
        rootName={navRoot.root.name}
        teams={navRoot.children}
        currentId={view.root.id}
        showsFlags={navRoot.children.some((t) => t.flag !== null)}
      />

      <div>
        <nav className="crumbs" aria-label="Breadcrumb">
          <Link href="/">Home</Link>
          <span className="sep">›</span>
          <span>{view.cycle.name}</span>
          {/* Ancestors above the nav root are dropped: showing a crumb the
              viewer cannot open is a dead end, and for most people the company
              node is not theirs to see. */}
          {view.ancestry
            .slice(Math.max(0, view.ancestry.findIndex((n) => n.id === navRoot.root.id)))
            .map((node, i, visible) => {
            const isLast = i === visible.length - 1;
            return (
              <span key={node.id} style={{ display: "contents" }}>
                <span className="sep">›</span>
                {isLast ? (
                  <span aria-current="page">{node.name}</span>
                ) : (
                  <Link href={`/team/${node.id}`}>{node.name}</Link>
                )}
              </span>
            );
          })}
        </nav>

        <main className="page">
          <section>
            <p className="kicker">{view.cycle.name} · calibration</p>
            <h1>{view.root.name}</h1>
            {view.root.distribution ? (
              <p className="lede">
                {view.root.distribution.headcount} people
                {/* The Exceeding+ share only means something measured against
                    the guide, so it travels with the flag. Showing the number
                    while hiding the line is the same leak, one subtraction
                    away. */}
                {view.root.flag
                  ? ` · ${pct(view.root.distribution.exceedingPlusShare)} rated Exceeding or above, against a ${thresholdPct} guide.`
                  : " rated this cycle."}
              </p>
            ) : view.root.withheldReason === "BELOW_MIN_SIZE" ? (
              <p className="lede">
                This group has fewer than {view.root.minGroupSize} people, so its ratings are not
                shown — a distribution over a group this small says too much about the individuals
                in it.
              </p>
            ) : view.root.withheldReason === "CHILD_RESIDUAL" ? (
              <p className="lede">
                The {kindLabel} total is not shown, because the groups inside it are small enough
                that subtracting from it would give them away.
              </p>
            ) : (
              <p className="lede">
                Showing only what you lead. The {kindLabel} roll-up covers people outside your line,
                so it is not shown.
              </p>
            )}
          </section>

          {view.root.distribution && (
            <section className="stats">
              <div className="stat">
                <b>{view.root.distribution.headcount}</b>
                <span>people in scope</span>
              </div>
              {view.root.flag ? (
                <div className="stat">
                  <b>{pct(view.root.distribution.exceedingPlusShare)}</b>
                  <span>Exceeding or above</span>
                </div>
              ) : (
                <div className="stat">
                  <b>
                    {view.root.distribution.counts.find((c) => c.level.key === "EXCEEDING")?.count ??
                      0}
                  </b>
                  <span>rated Exceeding</span>
                </div>
              )}
              {/* On a leaf team there are no child groups to count, so the
                  tile reports this team's own status rather than a zero that
                  contradicts the headline. */}
              {view.children.length === 0 ? (
                view.root.flag ? (
                  <div className="stat">
                    <b>{view.root.flag.flagged ? "Yes" : "No"}</b>
                    <span>
                      {view.root.flag.flagged
                        ? "flagged for discussion"
                        : "not flagged — within guide"}
                    </span>
                  </div>
                ) : (
                  // A team lead does not get told their own team is flagged,
                  // so the third tile reports evidence instead of status.
                  <div className="stat">
                    <b>{view.root.distribution.counts.find((c) => c.level.key === "STRONG")?.count ?? 0}</b>
                    <span>rated Strong</span>
                  </div>
                )
              ) : (
                <div className="stat">
                  <b>{flaggedCount}</b>
                  <span>{flaggedCount === 1 ? "group" : "groups"} flagged for discussion</span>
                </div>
              )}
            </section>
          )}

          {view.children.length > 0 ? (
            <section className="teams">
              <h2>Teams</h2>
              <p className="note" style={{ marginTop: -6 }}>
                {view.children.every((t) => t.view.suppressed)
                  ? "Every group here is too small to show on its own."
                  : "Select a team to see its level breakdown."}
              </p>
              {view.children.map((team) => (
                <TeamCard key={team.id} team={team} cycleName={view.cycle.name} />
              ))}
            </section>
          ) : (
            view.root.distribution && (
              <section className="card">
                <h2>Level breakdown</h2>
                <div className="bars">
                  {view.root.distribution.counts
                    .slice()
                    .reverse()
                    .map((c) => (
                      <div
                        key={c.level.key}
                        className={`bar${c.level.isExceedingOrAbove ? " counted" : ""}`}
                      >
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
                <p className="note">No sub-teams. This is the whole group.</p>
              </section>
            )
          )}

          {assistant}

          {people}

          <p className="note">
            Groups under 5 stay hidden, and a second group is hidden where one visible team would
            otherwise give the hidden one away. All data is made up.
          </p>
        </main>
      </div>
    </div>
  );
}
