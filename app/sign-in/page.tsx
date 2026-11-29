import { connection } from "next/server";
import { prisma } from "@/lib/db";
import { signInAction } from "../actions";
import { Logo } from "../components/logo";
import { ThemeToggle } from "../components/theme-toggle";

export const instant = false;

/**
 * Three viewers, not twenty-nine. Each one demonstrates a different rung of
 * the access rules, which is the only reason this screen exists.
 */
const CHOICES = [
  {
    key: "member",
    find: { firstName: "Ana" },
    role: "MEMBER" as const,
    label: "Team member",
    blurb: "Sees their own rating only. No team aggregates, no department view.",
  },
  {
    key: "manager",
    find: { firstName: "Mara" },
    role: "MEMBER" as const,
    label: "Team lead",
    blurb: "Sees and can change their own team. No sibling teams, no department roll-up.",
  },
  {
    key: "leader",
    find: { firstName: "Belle" },
    role: "MEMBER" as const,
    label: "Department leader",
    blurb: "Sees every team in the department, and runs the calibration session.",
  },
  {
    key: "people-admin",
    find: { firstName: "Nadia" },
    role: "PEOPLE_ADMIN" as const,
    label: "People and Culture",
    blurb:
      "Sees everyone, everywhere. Leads no team — this is the one access that is granted rather than derived from the org tree.",
  },
];

export default async function SignIn() {
  await connection();

  const people = await Promise.all(
    CHOICES.map(async (c) => ({
      ...c,
      person: await prisma.person.findFirst({
        where: c.find,
        select: { id: true, firstName: true, lastName: true, team: { select: { name: true } } },
      }),
    })),
  );
  const available = people.filter((p) => p.person !== null);

  return (
    <main className="wrap page" style={{ maxWidth: 620 }}>
      <section style={{ display: "grid", gap: 10 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ color: "var(--ink)" }}>
            <Logo size={30} />
          </span>
          <span className="toggle-on-light">
            <ThemeToggle />
          </span>
        </div>
        <h1>Sign in</h1>
      </section>

      <p className="lede">Choose who to sign in as.</p>

      <div className="viewer-list">
        {available.map((c) => (
          <form key={c.key} action={signInAction} className="viewer-option">
            <input type="hidden" name="personId" value={c.person!.id} />
            <input type="hidden" name="role" value={c.role} />
            <button type="submit" className="viewer-btn">
              <span className="viewer-role">{c.label}</span>
              <span className="viewer-name">
                {c.person!.firstName} {c.person!.lastName ?? ""} · {c.person!.team.name}
              </span>
              <span className="viewer-blurb">{c.blurb}</span>
            </button>
          </form>
        ))}
      </div>

      <p className="note">Demo sign-in. No passwords — access rules are real, identity is not.</p>
    </main>
  );
}
