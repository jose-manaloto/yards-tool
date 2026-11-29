import Link from "next/link";
import type { TeamNodeView } from "@/lib/calibration";

/**
 * Org navigation. Renders the same tree the view uses, at whatever depth it
 * happens to be — nothing here knows how many levels an org has.
 */
export function Sidebar({
  cycleName,
  rootId,
  rootName,
  teams,
  currentId,
  showsFlags,
}: {
  cycleName: string;
  rootId: string;
  rootName: string;
  teams: TeamNodeView[];
  currentId: string;
  /** False when this viewer is not entitled to any flag status. */
  showsFlags: boolean;
}) {
  return (
    <nav className="sidebar" aria-label="Organisation">
      <div className="nav-group">
        <p className="nav-title">{cycleName}</p>
        <Link
          href={`/team/${rootId}`}
          className="nav-item"
          aria-current={currentId === rootId ? "page" : undefined}
        >
          {rootName}
        </Link>
        {teams.map((team) => (
          <NavNode key={team.id} team={team} depth={1} currentId={currentId} />
        ))}
      </div>

      <div className="nav-group">
        <p className="nav-title">Legend</p>
        <p className="note" style={{ padding: "0 12px" }}>
          {showsFlags
            ? "A dot marks a group flagged for discussion. Hidden groups have fewer than 5 people."
            : "Hidden groups have fewer than 5 people."}
        </p>
      </div>
    </nav>
  );
}

function NavNode({
  team,
  depth,
  currentId,
}: {
  team: TeamNodeView;
  depth: number;
  currentId: string;
}) {
  const flagged = team.flag?.flagged ?? false;
  const suppressed = team.view.suppressed;

  return (
    <div>
      <Link
        href={`/team/${team.id}`}
        className={`nav-item depth-${Math.min(depth, 2)}`}
        aria-current={currentId === team.id ? "page" : undefined}
      >
        <span style={suppressed ? { opacity: 0.6 } : undefined}>{team.name}</span>
        {flagged && <span className="nav-dot flagged" aria-label="Flagged" />}
      </Link>
      {team.children.length > 0 && (
        <div className="nav-children">
          {team.children.map((child) => (
            <NavNode key={child.id} team={child} depth={depth + 1} currentId={currentId} />
          ))}
        </div>
      )}
    </div>
  );
}
