import { prisma } from "./db";
import {
  buildOrgGraph,
  canChangePersonRating,
  canViewPersonRating,
  canViewTeamAggregate,
  canViewTeamFlag,
  type OrgGraph,
  type Viewer,
} from "./authz";
import {
  applySuppression,
  canPublishParentTotal,
  computeDistribution,
  evaluateFlag,
  MIN_GROUP_SIZE,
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

export interface TeamNodeView {
  id: string;
  name: string;
  kind: "COMPANY" | "DEPARTMENT" | "TEAM";
  /** Distribution for this node and everything beneath it. */
  view: MaybeSuppressed;
  flag: ReturnType<typeof evaluateFlag> | null;
  /** Direct members only, excluding sub-teams. Null when suppressed. */
  ownHeadcount: number | null;
  children: TeamNodeView[];
}

/**
 * The calibration view for any node in the org tree: a department, a team with
 * squads beneath it, or a leaf. The same function serves every level, because
 * the tree makes them the same shape.
 */
export async function loadTeamTreeView(viewer: Viewer, cycleName: string, rootTeamId: string) {
  const cycle = await prisma.calibrationCycle.findUniqueOrThrow({ where: { name: cycleName } });
  const root = await prisma.team.findUniqueOrThrow({ where: { id: rootTeamId } });

  const { graph, nodes, names } = await loadGraph();
  const kindById = new Map(nodes.map((n) => [n.id, n.kind]));

  const childrenOf = (id: string) =>
    nodes.filter((n) => n.parentId === id).sort((a, b) => a.name.localeCompare(b.name));

  // Entry is allowed if the viewer can see this node or anything beneath it.
  const everythingBelow = descendantIds(rootTeamId, nodes);
  const canSeeAnything =
    canViewTeamAggregate(viewer, rootTeamId, graph) ||
    everythingBelow.some((id) => canViewTeamAggregate(viewer, id, graph));
  if (!canSeeAnything) {
    throw new AccessDeniedError("You do not have access to this team.");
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

  /**
   * Suppression is computed across a full sibling set before entitlement is
   * applied. The order matters: filtering first would change which groups count
   * as siblings, so the residual rule would protect the wrong group.
   */
  function buildLevel(siblings: OrgNode[]): TeamNodeView[] {
    const distributions = siblings.map((s) => rollUp(s.id, nodes, byNode));
    const visibility = applySuppression(distributions);

    return siblings
      .map((sibling, i) => {
        let v = visibility[i];
        const children = buildLevel(childrenOf(sibling.id));

        // A node may survive sibling suppression and still have to be hidden,
        // because publishing its roll-up would give away the children hidden
        // beneath it. Checked after the subtree is built, since it depends on
        // which of those children ended up suppressed.
        if (!v.suppressed && children.length > 0) {
          const childDistributions = children.map((c) =>
            c.view.suppressed
              ? computeDistribution(c.id, byNode.get(c.id) ?? [])
              : c.view.distribution,
          );
          const suppressedChildIds = new Set(
            children.filter((c) => c.view.suppressed).map((c) => c.id),
          );

          if (
            !canPublishParentTotal({
              parentHeadcount: v.distribution.headcount,
              ownHeadcount: byNode.get(sibling.id)?.length ?? 0,
              childDistributions,
              suppressedChildIds,
            })
          ) {
            v = {
              suppressed: true as const,
              nodeId: sibling.id,
              reason: "CHILD_RESIDUAL",
              minGroupSize: MIN_GROUP_SIZE,
            };
          }
        }

        return {
          id: sibling.id,
          name: names.get(sibling.id) ?? "Unknown",
          kind: kindById.get(sibling.id) ?? "TEAM",
          view: v,
          // Withheld from the team's own lead: the flag is the agenda for the
          // level above, and showing it first invites pre-emptive adjustment.
          flag:
            v.suppressed || !canViewTeamFlag(viewer, sibling.id, graph)
              ? null
              : evaluateFlag(v.distribution),
          ownHeadcount: v.suppressed ? null : (byNode.get(sibling.id)?.length ?? 0),
          children,
        };
      })
      .filter((t) => canViewTeamAggregate(viewer, t.id, graph) || t.children.length > 0);
  }

  const rootDistribution = rollUp(rootTeamId, nodes, byNode);
  const children = buildLevel(childrenOf(rootTeamId));

  // The root is subject to the same rule as any other node: it may not publish
  // a total that gives away the groups hidden beneath it.
  const rootChildDistributions = children.map((c) =>
    c.view.suppressed ? computeDistribution(c.id, byNode.get(c.id) ?? []) : c.view.distribution,
  );
  // The minimum-group rule applies to the node being viewed, not only to the
  // nodes listed beneath it. Without this, a group hidden in its parent's list
  // would give up its whole distribution to anyone opening it directly.
  const rootIsBigEnough = rootDistribution.headcount >= MIN_GROUP_SIZE;

  const rootTotalIsSafe =
    rootIsBigEnough &&
    (children.length === 0 ||
      canPublishParentTotal({
        parentHeadcount: rootDistribution.headcount,
        ownHeadcount: byNode.get(rootTeamId)?.length ?? 0,
        childDistributions: rootChildDistributions,
        suppressedChildIds: new Set(children.filter((c) => c.view.suppressed).map((c) => c.id)),
      }));

  // Withheld unless entitled: a roll-up covering people outside the viewer's
  // line would let them subtract their way to the rest.
  const canSeeRootTotals = canViewTeamAggregate(viewer, rootTeamId, graph) && rootTotalIsSafe;

  return {
    cycle,
    root: {
      id: root.id,
      name: root.name,
      kind: root.kind,
      distribution: canSeeRootTotals ? rootDistribution : null,
      flag:
        canSeeRootTotals && canViewTeamFlag(viewer, rootTeamId, graph)
          ? evaluateFlag(rootDistribution)
          : null,
      ownHeadcount: canSeeRootTotals ? (byNode.get(rootTeamId)?.length ?? 0) : null,
      /** Distinguishes "not yours to see" from "hidden to protect a small group". */
      withheldReason: !canViewTeamAggregate(viewer, rootTeamId, graph)
        ? ("NOT_ENTITLED" as const)
        : !rootIsBigEnough
          ? ("BELOW_MIN_SIZE" as const)
          : rootTotalIsSafe
            ? null
            : ("CHILD_RESIDUAL" as const),
      minGroupSize: MIN_GROUP_SIZE,
    },
    ancestry: ancestryOf(root.id, nodes).map((id) => ({
      id,
      name: names.get(id) ?? "Unknown",
      kind: kindById.get(id) ?? "TEAM",
    })),
    children,
  };
}

function descendantIds(id: string, nodes: readonly OrgNode[]): string[] {
  const out: string[] = [];
  const queue = nodes.filter((n) => n.parentId === id);
  const seen = new Set<string>([id]);
  while (queue.length > 0) {
    const next = queue.shift()!;
    if (seen.has(next.id)) continue;
    seen.add(next.id);
    out.push(next.id);
    queue.push(...nodes.filter((n) => n.parentId === next.id));
  }
  return out;
}

/** Root-first path to this node, inclusive. */
function ancestryOf(id: string, nodes: readonly OrgNode[]): string[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const chain: string[] = [];
  const seen = new Set<string>();
  let current: string | null = id;
  while (current !== null && !seen.has(current)) {
    chain.unshift(current);
    seen.add(current);
    current = byId.get(current)?.parentId ?? null;
  }
  return chain;
}

/** Convenience wrapper: resolve a department by name, then load its tree. */
export async function loadDepartmentView(
  viewer: Viewer,
  cycleName: string,
  departmentName: string,
) {
  const department = await prisma.team.findFirstOrThrow({ where: { name: departmentName } });
  return loadTeamTreeView(viewer, cycleName, department.id);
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
    orderBy: [{ level: { ordinal: "desc" } }, { person: { firstName: "asc" } }],
  });

  const allowed = rows.filter((r) => canViewPersonRating(viewer, r.personId, graph));
  return { ratings: allowed, withheldCount: rows.length - allowed.length };
}

/**
 * Everything the inline change UI needs for one team: current ratings, the
 * superseded history behind each, and whether the viewer may change them.
 *
 * Self-assessments are deliberately absent. They are context for the person's
 * own conversation with their manager, not material for a calibration session.
 */
export async function loadTeamForChange(viewer: Viewer, cycleName: string, teamId: string) {
  const cycle = await prisma.calibrationCycle.findUniqueOrThrow({ where: { name: cycleName } });
  const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId } });
  const { graph } = await loadGraph();

  if (!canViewTeamAggregate(viewer, teamId, graph)) {
    throw new AccessDeniedError("You do not have access to this team.");
  }

  const [all, levels] = await Promise.all([
    prisma.rating.findMany({
      where: { cycleId: cycle.id, teamIdAtRating: teamId, isSelf: false },
      include: {
        level: true,
        person: { select: { id: true, firstName: true, lastName: true, preferredName: true } },
        proposedBy: { select: { firstName: true, lastName: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.ratingLevel.findMany({ orderBy: { ordinal: "asc" } }),
  ]);

  const visible = all.filter((r) => canViewPersonRating(viewer, r.personId, graph));
  const byPerson = new Map<string, typeof visible>();
  for (const r of visible) {
    byPerson.set(r.personId, [...(byPerson.get(r.personId) ?? []), r]);
  }

  const people = [...byPerson.entries()]
    .map(([personId, chain]) => {
      const current = chain.find((r) => r.isActive) ?? chain[chain.length - 1];
      return {
        personId,
        name:
          `${current.person.preferredName ?? current.person.firstName} ${current.person.lastName ?? ""}`.trim(),
        current,
        /** Superseded rows, oldest first. Empty when nothing has changed. */
        history: chain.filter((r) => !r.isActive),
        canChange: canChangePersonRating(viewer, personId, graph),
      };
    })
    .sort((a, b) => b.current.level.ordinal - a.current.level.ordinal || a.name.localeCompare(b.name));

  const withheldCount =
    new Set(all.map((r) => r.personId)).size - new Set(visible.map((r) => r.personId)).size;

  return {
    cycle,
    team,
    people,
    levels,
    withheldCount,
    isOpen: cycle.status !== "CLOSED",
  };
}

export class RatingChangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RatingChangeError";
  }
}

/**
 * Supersede a rating.
 *
 * One operation for every kind of change: a manager adjusting their own
 * proposal, a session moving someone up or down, or a revert back to an
 * earlier level. Append-only — the previous row is deactivated, never edited,
 * so the chain is the complete history.
 *
 * The database enforces that a superseding row carries a non-empty reason and
 * that only one manager rating per person per cycle is active, so a bug here
 * fails loudly rather than silently miscounting.
 */
export async function changeRating({
  viewer,
  ratingId,
  toLevelId,
  reason,
}: {
  viewer: Viewer;
  ratingId: string;
  toLevelId: string;
  reason: string;
}) {
  const trimmed = reason.trim();
  if (trimmed.length < 10) {
    throw new RatingChangeError(
      "A written reason is required, and it needs to say enough to be useful later.",
    );
  }

  // The author is written to the new row, so a viewer who no longer exists
  // must be refused here rather than failing later on a foreign key.
  const author = await prisma.person.findUnique({
    where: { id: viewer.personId },
    select: { id: true },
  });
  if (!author) {
    throw new RatingChangeError("Your session is out of date. Sign in again to continue.");
  }

  const current = await prisma.rating.findUniqueOrThrow({
    where: { id: ratingId },
    include: { cycle: true, level: true },
  });

  if (!current.isActive) {
    throw new RatingChangeError("That rating has already been superseded. Reload and try again.");
  }
  if (current.isSelf) {
    throw new RatingChangeError("A self-assessment cannot be changed by someone else.");
  }
  if (current.cycle.status === "CLOSED") {
    throw new RatingChangeError("This cycle is closed.");
  }

  const { graph } = await loadGraph();
  if (!canChangePersonRating(viewer, current.personId, graph)) {
    throw new AccessDeniedError("You do not have access to change this rating.");
  }

  const toLevel = await prisma.ratingLevel.findUniqueOrThrow({ where: { id: toLevelId } });
  if (toLevel.id === current.levelId) {
    throw new RatingChangeError("That is already the current rating.");
  }

  // Both statements in one transaction: the partial unique index means a
  // concurrent change fails here rather than leaving two active ratings.
  await prisma.$transaction([
    prisma.rating.update({ where: { id: current.id }, data: { isActive: false } }),
    prisma.rating.create({
      data: {
        cycleId: current.cycleId,
        personId: current.personId,
        teamIdAtRating: current.teamIdAtRating,
        levelId: toLevel.id,
        evidence: current.evidence,
        modifiesRatingId: current.id,
        reason: trimmed,
        proposedByPersonId: viewer.personId,
      },
    }),
  ]);

  return { from: current.level.key, to: toLevel.key, teamId: current.teamIdAtRating };
}

/**
 * Build the assistant's view of a team. Goes through the same entitlement
 * checks as everything else, so the assistant can only summarise what the
 * person asking is allowed to see.
 */
export async function loadAssistantBrief(viewer: Viewer, cycleName: string, teamId: string) {
  const cycle = await prisma.calibrationCycle.findUniqueOrThrow({ where: { name: cycleName } });
  const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId } });
  const { graph, nodes, names } = await loadGraph();

  if (!canViewTeamAggregate(viewer, teamId, graph)) {
    throw new AccessDeniedError("You do not have access to this team.");
  }

  const rows = await prisma.rating.findMany({
    where: { cycleId: cycle.id, isActive: true, isSelf: false },
    select: {
      personId: true,
      teamIdAtRating: true,
      evidence: true,
      modifiesRatingId: true,
      level: { select: { key: true } },
    },
  });

  const byNode = new Map<string, CountedRating[]>();
  for (const r of rows) {
    const list = byNode.get(r.teamIdAtRating) ?? [];
    list.push({ personId: r.personId, levelKey: r.level.key as LevelKey });
    byNode.set(r.teamIdAtRating, list);
  }

  const distribution = rollUp(teamId, nodes, byNode);
  if (distribution.headcount < MIN_GROUP_SIZE) {
    throw new AccessDeniedError(
      "This group is too small to summarise without saying too much about the people in it.",
    );
  }

  const teamRows = rows.filter((r) => r.teamIdAtRating === teamId);
  const THIN = 40;

  // The parent comparison is withheld unless the viewer may see the parent,
  // so the assistant cannot leak a roll-up the UI would have hidden.
  const parentId = team.parentTeamId;
  const parentVisible = parentId !== null && canViewTeamAggregate(viewer, parentId, graph);
  const parentDistribution = parentVisible ? rollUp(parentId, nodes, byNode) : null;

  return {
    cycle,
    team,
    distribution,
    // Same rule as the UI: the assistant does not tell a team lead their own
    // team is flagged.
    flag: canViewTeamFlag(viewer, teamId, graph) ? evaluateFlag(distribution) : null,
    parentName: parentVisible ? (names.get(parentId) ?? null) : null,
    parentComparison:
      parentDistribution && parentDistribution.headcount >= MIN_GROUP_SIZE
        ? {
            exceedingPlusShare: parentDistribution.exceedingPlusShare,
            belowShare:
              parentDistribution.counts.find((c) => c.level.key === "BELOW")?.share ?? 0,
          }
        : null,
    evidence: {
      personCount: teamRows.length,
      thinCount: teamRows.filter((r) => {
        const len = r.evidence?.trim().length ?? 0;
        return len > 0 && len < THIN;
      }).length,
      missingCount: teamRows.filter((r) => (r.evidence?.trim().length ?? 0) === 0).length,
    },
    recentChanges: teamRows.filter((r) => r.modifiesRatingId !== null).length,
  };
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
