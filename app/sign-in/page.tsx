import { connection } from "next/server";
import { prisma } from "@/lib/db";
import { signInAction } from "../actions";
import { Logo } from "../components/logo";
import { ThemeToggle } from "../components/theme-toggle";

export const instant = false;

export default async function SignIn() {
  await connection();

  const people = await prisma.person.findMany({
    orderBy: [{ team: { name: "asc" } }, { firstName: "asc" }],
    select: {
      id: true,
      firstName: true,
      lastName: true,
      team: { select: { name: true } },
      leads: { select: { name: true } },
    },
  });

  return (
    <main className="wrap page" style={{ maxWidth: 560 }}>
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

      <p className="callout">
        <strong>Demo only.</strong> There are no passwords — pick a person and the app trusts you.
        This exists so the permissions layer can be shown off. Production would swap this one module
        for a real identity provider; nothing downstream changes.
      </p>

      <form action={signInAction} className="card">
        <label className="field">
          <span>Sign in as</span>
          <select name="personId" required>
            {people.map((p) => {
              const leads = p.leads.map((l) => l.name).join(", ");
              return (
                <option key={p.id} value={p.id}>
                  {`${p.firstName}${p.lastName ? ` ${p.lastName}` : ""} — ${p.team.name}${
                    leads ? ` (leads ${leads})` : ""
                  }`}
                </option>
              );
            })}
          </select>
        </label>

        <label className="field">
          <span>Role</span>
          <select name="role">
            <option value="MEMBER">Member — access from the org tree</option>
            <option value="HR_ADMIN">HR admin — sees everyone</option>
          </select>
        </label>

        <div>
          <button type="submit">Sign in</button>
        </div>
      </form>

      <p className="note">
        Try a department leader to see every team, a team lead to see only their own, or anyone else
        to see the access rules refuse.
      </p>
    </main>
  );
}
