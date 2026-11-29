/**
 * Authorisation. Pure functions over plain data, like the rules engine, so the
 * access rules can be tested without a database and cannot drift between the
 * web UI and the MCP server.
 *
 * Visibility is derived from the org tree rather than stored on Person, so a
 * reorg updates permissions automatically. The one exception is PEOPLE_ADMIN,
 * which is a deliberate, explicit grant.
 */

export type Role = "MEMBER" | "PEOPLE_ADMIN";

export interface Viewer {
  personId: string;
  role: Role;
}

/** The minimum shape the rules need. Keeps this module free of Prisma types. */
export interface PersonNode {
  id: string;
  teamId: string;
  managerId: string | null;
}

export interface TeamNode {
  id: string;
  parentTeamId: string | null;
  leaderId: string | null;
}

export interface OrgGraph {
  people: ReadonlyMap<string, PersonNode>;
  teams: ReadonlyMap<string, TeamNode>;
}

export function buildOrgGraph(
  people: readonly PersonNode[],
  teams: readonly TeamNode[],
): OrgGraph {
  return {
    people: new Map(people.map((p) => [p.id, p])),
    teams: new Map(teams.map((t) => [t.id, t])),
  };
}

/** Walk up the reporting line. Cycle-safe. */
export function isInReportingLineOf(
  viewerId: string,
  subjectId: string,
  graph: OrgGraph,
): boolean {
  const seen = new Set<string>();
  let current = graph.people.get(subjectId)?.managerId ?? null;
  while (current !== null && !seen.has(current)) {
    if (current === viewerId) return true;
    seen.add(current);
    current = graph.people.get(current)?.managerId ?? null;
  }
  return false;
}

/** Every team from this one up to the root. Cycle-safe. */
export function teamAncestry(teamId: string, graph: OrgGraph): string[] {
  const chain: string[] = [];
  const seen = new Set<string>();
  let current: string | null = teamId;
  while (current !== null && !seen.has(current)) {
    chain.push(current);
    seen.add(current);
    current = graph.teams.get(current)?.parentTeamId ?? null;
  }
  return chain;
}

/** True if the viewer leads this team or any team above it. */
export function leadsTeamOrAncestor(viewerId: string, teamId: string, graph: OrgGraph): boolean {
  return teamAncestry(teamId, graph).some((id) => graph.teams.get(id)?.leaderId === viewerId);
}

/**
 * Can the viewer see this person's rating, evidence and history?
 *
 * Yes if: they are the subject, somewhere in the subject's reporting line, or
 * lead the subject's team or a team above it. PEOPLE_ADMIN sees everyone.
 *
 * Note that being a peer is not enough — same team does not grant access.
 */
export function canViewPersonRating(
  viewer: Viewer,
  subjectId: string,
  graph: OrgGraph,
): boolean {
  if (viewer.role === "PEOPLE_ADMIN") return true;
  if (viewer.personId === subjectId) return true;

  const subject = graph.people.get(subjectId);
  if (!subject) return false;

  if (isInReportingLineOf(viewer.personId, subjectId, graph)) return true;
  return leadsTeamOrAncestor(viewer.personId, subject.teamId, graph);
}

/**
 * Can the viewer change this person's rating?
 *
 * Narrower than viewing: you may never change your own rating, even as
 * PEOPLE_ADMIN. Self-assessment is a separate act with its own path.
 */
export function canChangePersonRating(
  viewer: Viewer,
  subjectId: string,
  graph: OrgGraph,
): boolean {
  if (viewer.personId === subjectId) return false;
  return canViewPersonRating(viewer, subjectId, graph);
}

/**
 * Can the viewer see aggregate numbers for a team (not individual ratings)?
 *
 * Only if they lead that team, or lead a team above it. Being a member of a
 * team is deliberately not enough: an aggregate over a small group is close to
 * individual data, and letting everyone see their own department's roll-up
 * would leak upward from the people the group is meant to protect.
 */
export function canViewTeamAggregate(viewer: Viewer, teamId: string, graph: OrgGraph): boolean {
  if (viewer.role === "PEOPLE_ADMIN") return true;
  return leadsTeamOrAncestor(viewer.personId, teamId, graph);
}

/**
 * Can the viewer see whether a group has been flagged?
 *
 * Narrower than seeing the distribution. A flag is the agenda for a
 * department-level conversation, so it belongs to whoever runs that
 * conversation — the leader *above* the group, not the group's own lead.
 *
 * A team lead still sees their own team's numbers and can draw their own
 * conclusions; what they do not get is the tool telling them, before the
 * session, that their team is on the list. That keeps the flag a prompt to
 * talk rather than a target to pre-emptively manage.
 */
export function canViewTeamFlag(viewer: Viewer, teamId: string, graph: OrgGraph): boolean {
  if (viewer.role === "PEOPLE_ADMIN") return true;

  // Leading the team itself is not enough; the flag belongs to the level above.
  const parentId = graph.teams.get(teamId)?.parentTeamId ?? null;
  if (parentId === null) return false;
  return leadsTeamOrAncestor(viewer.personId, parentId, graph);
}

/** Teams whose aggregate the viewer may see, from a candidate list. */
export function visibleTeams(
  viewer: Viewer,
  teamIds: readonly string[],
  graph: OrgGraph,
): string[] {
  return teamIds.filter((id) => canViewTeamAggregate(viewer, id, graph));
}
