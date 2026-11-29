import { prisma } from "./db";
import {
  buildOrgGraph,
  canViewPersonRating,
  canViewTeamAggregate,
  type OrgGraph,
  type Viewer,
} from "./authz";
import {
  applySuppression,
  computeDistribution,
  evaluateFlag,
  rollUp,
  type CountedRating,
  type LevelKey,
  type MaybeSuppressed,
  type OrgNode,
} from "./rules";

/**
 * The only read path for rating data. Both the web UI and the MCP server go
 * through here, so the web user and the agent see exactly the same thing.
 *
 * Three rules are applied here and cannot be skipped by a caller:
 *   1. self-ratings never enter a distribution
 *   2. small groups are suppressed, including the sibling-residual case
 *   3. the viewer only sees teams and people they are entitled to
 */

export class AccessDeniedError extends Error {
  constructor(message = "You do not have access to that.") {
    super(message);
    this.name = "AccessDeniedError";
  }
}

async function loadGraph(): Promise<{ graph: OrgGraph; nodes: OrgNode[]; names: Map<string, string> }> {
  const [people, teams] = await Promise.all([
    prisma.person.findMany({ select: { id: true, teamId: true, managerId: true } }),
    prisma.team.findMany({ select: { id: true, name: true, kind: true, parentTeamId: true, leaderId: true } }),
  ]);

  return {
    graph: buildOrgGraph(people, teams),
    nodes: teams.map((t) => ({ id: t.id, name: t.name, kind: t.kind, parentId: t.parentTeamId })),
    names: new Map(teams.map((t) => [t.id, t.name])),
  };
}

export async function loadDepartmentView(
  viewer: Viewer,
  cycleName: string,
  departmentName: string,
) {
  const cycle = await prisma.calibrationCycle.findUniqueOrThrow({ where: { name: cycleName } });
  const department = await prisma.team.findFirstOrThrow({
    where: { name: departmentName },
    include: { children: { orderBy: { name: "asc" } } },
  });

  const { graph, nodes, names } = await loadGraph();

  // Entry is allowed if the viewer can see the department itself or any team
  // within it — a team lead gets the page, scoped to their own team.
  const canSeeAnything =
    canViewTeamAggregate(viewer, department.id, graph) ||
    department.children.some((c) => canViewTeamAggregate(viewer, c.id, graph));
  if (!canSeeAnything) {
    throw new AccessDeniedError("You do not have access to this department.");
  }

  // isSelf: false is the line that keeps self-assessments out of every count.
  const rows = await prisma.rating.findMany({
    where: { cycleId: cycle.id, isActive: true, isSelf: false },
    select: { personId: true, teamIdAtRating: true, level: { select: { key: true } } },
  });

  const byNode = new Map<string, CountedRating[]>();
  for (const r of rows) {
    const list = byNode.get(r.teamIdAtRating) ?? [];
    list.push({ personId: r.personId, levelKey: r.level.key as LevelKey });
    byNode.set(r.teamIdAtRating, list);
  }

  const departmentDistribution = rollUp(department.id, nodes, byNode);

  // Suppression is computed over every sibling, then entitlement is applied.
  // Doing it in this order matters: if we filtered first, a viewer who can see
  // only some teams would change which groups count as siblings, and the
  // residual rule would protect the wrong group.
  const teamDistributions = department.children.map((child) =>
    computeDistribution(child.id, byNode.get(child.id) ?? []),
  );
  const visibility: MaybeSuppressed[] = applySuppression(teamDistributions);

  const teams = visibility
    .map((v) => {
      const nodeId = v.suppressed ? v.nodeId : v.distribution.nodeId;
      return {
        id: nodeId,
        name: names.get(nodeId) ?? "Unknown",
        view: v,
        flag: v.suppressed ? null : evaluateFlag(v.distribution),
      };
    })
    .filter((t) => canViewTeamAggregate(viewer, t.id, graph));

  // The department roll-up covers people outside a team lead's line, so it is
  // withheld unless the viewer is entitled to the department itself. Returning
  // it alongside a filtered team list would leak the total they cannot see.
  const canSeeDepartmentTotals = canViewTeamAggregate(viewer, department.id, graph);

  return {
    cycle,
    department: { id: department.id, name: department.name },
    departmentDistribution: canSeeDepartmentTotals ? departmentDistribution : null,
    departmentFlag: canSeeDepartmentTotals ? evaluateFlag(departmentDistribution) : null,
    teams,
  };
}

/**
 * Individual ratings for a team, for the people the viewer is entitled to see.
 * Returns the count withheld so the UI can be honest about what is hidden
 * rather than silently showing a short list.
 */
export async function loadTeamRatings(viewer: Viewer, cycleName: string, teamId: string) {
  const cycle = await prisma.calibrationCycle.findUniqueOrThrow({ where: { name: cycleName } });
  const { graph } = await loadGraph();

  if (!canViewTeamAggregate(viewer, teamId, graph)) {
    throw new AccessDeniedError("You do not have access to this team.");
  }

  const rows = await prisma.rating.findMany({
    where: { cycleId: cycle.id, teamIdAtRating: teamId, isActive: true, isSelf: false },
    include: {
      level: true,
      person: { select: { id: true, firstName: true, lastName: true, preferredName: true } },
      proposedBy: { select: { firstName: true, lastName: true } },
    },
    orderBy: { level: { ordinal: "desc" } },
  });

  const allowed = rows.filter((r) => canViewPersonRating(viewer, r.personId, graph));
  return { ratings: allowed, withheldCount: rows.length - allowed.length };
}

/** The history chain for one person, oldest first. */
export async function loadRatingHistory(viewer: Viewer, cycleName: string, personId: string) {
  const cycle = await prisma.calibrationCycle.findUniqueOrThrow({ where: { name: cycleName } });
  const { graph } = await loadGraph();

  if (!canViewPersonRating(viewer, personId, graph)) {
    throw new AccessDeniedError("You do not have access to this person's rating.");
  }

  const all = await prisma.rating.findMany({
    where: { cycleId: cycle.id, personId },
    orderBy: { createdAt: "asc" },
    include: {
      level: true,
      proposedBy: { select: { firstName: true, lastName: true } },
    },
  });

  return {
    selfRating: all.find((r) => r.isSelf) ?? null,
    chain: all.filter((r) => !r.isSelf),
  };
}
