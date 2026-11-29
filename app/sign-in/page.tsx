import { connection } from "next/server";
import { prisma } from "@/lib/db";
import { signInAction } from "../actions";

export const instant = false;

export default async function SignIn() {
  await connection();

  const people = await prisma.person.findMany({
    orderBy: [{ team: { name: "asc" } }, { firstName: "asc" }],
    select: {
      id: true,
      firstName: true,
      lastName: true,
      team: { select: { name: true, kind: true } },
      leads: { select: { name: true } },
    },
  });

  return (
    <main style={{ fontFamily: "system-ui, sans-serif", maxWidth: 560, margin: "0 auto", padding: 32 }}>
      <h1 style={{ marginBottom: 4 }}>Sign in</h1>
      <p
        style={{
          background: "#fff4e5",
          border: "1px solid #f0c893",
          borderRadius: 6,
          padding: "10px 12px",
          fontSize: 13,
          color: "#6b4a12",
        }}
      >
        <strong>Demo only.</strong> There are no passwords — pick a person and the app trusts you.
        This exists so the permissions layer can be shown off. Production would swap this one module
        for a real identity provider; nothing downstream changes.
      </p>

      <form action={signInAction} style={{ display: "grid", gap: 12, marginTop: 24 }}>
        <label style={{ display: "grid", gap: 4 }}>
          <span style={{ fontSize: 13, color: "#555" }}>Sign in as</span>
          <select name="personId" required style={{ padding: 8, fontSize: 15 }}>
            {people.map((p) => {
              const leads = p.leads.map((l) => l.name).join(", ");
              const label = `${p.firstName}${p.lastName ? ` ${p.lastName}` : ""} — ${p.team.name}${
                leads ? ` (leads ${leads})` : ""
              }`;
              return (
                <option key={p.id} value={p.id}>
                  {label}
                </option>
              );
            })}
          </select>
        </label>

        <label style={{ display: "grid", gap: 4 }}>
          <span style={{ fontSize: 13, color: "#555" }}>Role</span>
          <select name="role" style={{ padding: 8, fontSize: 15 }}>
            <option value="MEMBER">Member — access from the org tree</option>
            <option value="HR_ADMIN">HR admin — sees everyone</option>
          </select>
        </label>

        <button type="submit" style={{ padding: "10px 16px", fontSize: 15, cursor: "pointer" }}>
          Sign in
        </button>
      </form>
    </main>
  );
}
