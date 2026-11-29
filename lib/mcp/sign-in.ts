/**
 * Demo sign-in for the MCP endpoint.
 *
 * An agent asks to act as someone and the server mints the token. The agent
 * never constructs one — it has no access to DEMO_SESSION_SECRET — which is
 * the same property OAuth gives you, with the consent step stubbed out.
 *
 * Signing in grants nothing. Whoever is chosen, the agent gets exactly that
 * person's access: the permissions layer does not know or care that the caller
 * is a model.
 *
 * Production replaces this file and nothing else. Every tool already depends
 * on a `Viewer`, not on how one was obtained.
 */
import { prisma } from "../db";
import { encodeViewer } from "../session";
import type { Role } from "../authz";

export interface SignInOption {
  employeeId: string;
  name: string;
  team: string;
  /** What this person can see, in plain English. */
  access: string;
  suggestedRole: Role;
}

/**
 * Only people who demonstrate a distinct rung of the access rules. A list of
 * every employee would be worse for a demo and no more honest.
 */
const HIGHLIGHTED: readonly { firstName: string; access: string; role: Role }[] = [
  {
    firstName: "Ana",
    access: "Team member. Sees their own rating only — no team aggregates, no department view.",
    role: "MEMBER",
  },
  {
    firstName: "Mara",
    access:
      "Leads the Product team. Sees and can change her own team, but not sibling teams or the department roll-up.",
    role: "MEMBER",
  },
  {
    firstName: "Belle",
    access: "Leads the Product department. Sees every team within it, and runs the session.",
    role: "MEMBER",
  },
  {
    firstName: "Joon",
    access:
      "Leads Research, which has three people. Sees the team, but its distribution stays hidden — under five.",
    role: "MEMBER",
  },
  {
    firstName: "Nadia",
    access:
      "People Ecosystem. Sees everyone, everywhere. Leads no team, so this access is granted rather than derived.",
    role: "PEOPLE_ADMIN",
  },
];

export async function listSignInOptions(): Promise<SignInOption[]> {
  const people = await prisma.person.findMany({
    where: { firstName: { in: HIGHLIGHTED.map((h) => h.firstName) } },
    select: {
      employeeId: true,
      firstName: true,
      lastName: true,
      team: { select: { name: true } },
    },
  });

  return HIGHLIGHTED.flatMap((h) => {
    const person = people.find((p) => p.firstName === h.firstName);
    if (!person) return [];
    return [
      {
        employeeId: person.employeeId,
        name: `${person.firstName} ${person.lastName ?? ""}`.trim(),
        team: person.team.name,
        access: h.access,
        suggestedRole: h.role,
      },
    ];
  });
}

export async function signInByEmployeeId(employeeId: string, role: Role) {
  const person = await prisma.person.findUnique({
    where: { employeeId },
    select: {
      id: true,
      employeeId: true,
      firstName: true,
      lastName: true,
      team: { select: { name: true } },
    },
  });

  if (!person) {
    throw new Error(`No person with employeeId ${employeeId}. Call list_people first.`);
  }

  return {
    personId: person.id,
    actAsToken: encodeViewer({ personId: person.id, role }),
    actingAs: {
      employeeId: person.employeeId,
      name: `${person.firstName} ${person.lastName ?? ""}`.trim(),
      team: person.team.name,
      role,
    },
  };
}
