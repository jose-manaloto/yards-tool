import { prisma } from "./db";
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
 * The only way to read rating data. Two rules are applied here so no caller can
 * skip them:
 *   1. self-ratings never enter a distribution
 *   2. small groups are suppressed, including the sibling-residual case
 */
export async function loadDepartmentView(cycleName: string, departmentName: string) {
  const cycle = await prisma.calibrationCycle.findUniqueOrThrow({ where: { name: cycleName } });
  const department = await prisma.team.findFirstOrThrow({
    where: { name: departmentName },
    include: { children: { orderBy: { name: "asc" } } },
  });

  const allTeams = await prisma.team.findMany();
  const nodes: OrgNode[] = allTeams.map((t) => ({
    id: t.id,
    name: t.name,
    kind: t.kind,
    parentId: t.parentTeamId,
  }));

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
  const teamDistributions = department.children.map((child) =>
    computeDistribution(child.id, byNode.get(child.id) ?? []),
  );

  const visibility: MaybeSuppressed[] = applySuppression(teamDistributions);
  const nameById = new Map(allTeams.map((t) => [t.id, t.name]));

  const teams = visibility.map((v) => {
    const nodeId = v.suppressed ? v.nodeId : v.distribution.nodeId;
    return {
      id: nodeId,
      name: nameById.get(nodeId) ?? "Unknown",
      view: v,
      flag: v.suppressed ? null : evaluateFlag(v.distribution),
    };
  });

  return {
    cycle,
    department: { id: department.id, name: department.name },
    departmentDistribution,
    departmentFlag: evaluateFlag(departmentDistribution),
    teams,
  };
}

/** The history chain for one person, oldest first. Self-ratings shown separately. */
export async function loadRatingHistory(cycleName: string, personId: string) {
  const cycle = await prisma.calibrationCycle.findUniqueOrThrow({ where: { name: cycleName } });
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
