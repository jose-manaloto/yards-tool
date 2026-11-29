/**
 * What a viewer may look at, so an agent can discover rather than guess.
 *
 * Without this an agent has to invent a department name and a team id, and a
 * wrong guess is indistinguishable from a permission refusal — which is
 * exactly the confusion this was written to fix.
 *
 * It leaks nothing: a group appears here only if the viewer could already
 * open it, and the entry carries no numbers.
 */
import { prisma } from "../db";
import { buildOrgGraph, canViewTeamAggregate, type Viewer } from "../authz";

export async function listScope(viewer: Viewer) {
  const [cycles, teams, people] = await Promise.all([
    prisma.calibrationCycle.findMany({
      select: { name: true, status: true },
      orderBy: { opensAt: "desc" },
    }),
    prisma.team.findMany({
      select: { id: true, name: true, kind: true, parentTeamId: true, leaderId: true },
    }),
    prisma.person.findMany({ select: { id: true, teamId: true, managerId: true } }),
  ]);

  const graph = buildOrgGraph(people, teams);
  const nameById = new Map(teams.map((t) => [t.id, t.name]));

  const groups = teams
    .filter((t) => canViewTeamAggregate(viewer, t.id, graph))
    .map((t) => ({
      name: t.name,
      teamId: t.id,
      kind: t.kind,
      partOf: t.parentTeamId ? (nameById.get(t.parentTeamId) ?? null) : null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    cycles: cycles.map((c) => ({ name: c.name, status: c.status })),
    groups,
    note:
      groups.length === 0
        ? "You lead no groups, so there are no distributions to open. You can still see your own rating."
        : "Pass a name to get_department_view, or a teamId to get_team_ratings.",
  };
}
