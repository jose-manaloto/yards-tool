import { connection } from "next/server";
import { redirect } from "next/navigation";
import { AccessDeniedError, loadDepartmentView } from "@/lib/calibration";
import { getViewer } from "@/lib/session";
import { prisma } from "@/lib/db";
import { signOutAction } from "./actions";

// Ratings are live data: render on request rather than at build time.
export const instant = false;

function pct(n: number) {
  return `${Math.round(n * 100)}%`;
}

export default async function Home() {
  await connection();

  const viewer = await getViewer();
  if (!viewer) redirect("/sign-in");

  const me = await prisma.person.findUnique({
    where: { id: viewer.personId },
    select: { firstName: true, lastName: true, team: { select: { name: true } } },
  });

  let view: Awaited<ReturnType<typeof loadDepartmentView>> | null = null;
  let denied: string | null = null;
  try {
    view = await loadDepartmentView(viewer, "Q4 FY26", "Product department");
  } catch (err) {
    if (err instanceof AccessDeniedError) denied = err.message;
    else throw err;
  }

  return (
    <main style={{ fontFamily: "system-ui, sans-serif", maxWidth: 760, margin: "0 auto", padding: 32 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          fontSize: 13,
          color: "#555",
          borderBottom: "1px solid #eee",
          paddingBottom: 12,
          marginBottom: 24,
        }}
      >
        <span>
          Signed in as <strong>{me ? `${me.firstName} ${me.lastName ?? ""}`.trim() : "unknown"}</strong>
          {me ? ` · ${me.team.name}` : ""} · {viewer.role === "HR_ADMIN" ? "HR admin" : "Member"}
        </span>
        <form action={signOutAction}>
          <button type="submit" style={{ fontSize: 13, cursor: "pointer" }}>
            Switch person
          </button>
        </form>
      </div>

      {denied || !view ? (
        <>
          <h1>Product department</h1>
          <p style={{ color: "#8a4b00" }}>{denied ?? "Nothing to show."}</p>
          <p style={{ color: "#888", fontSize: 13 }}>
            Access comes from the org tree: you can see a team if you lead it, lead a team above it,
            or sit beneath it. Switch to a department leader to see the full view.
          </p>
        </>
      ) : (
        <>
          <h1 style={{ marginBottom: 4 }}>{view.department.name}</h1>
          <p style={{ color: "#666", marginTop: 0 }}>
            {view.cycle.name}
            {view.departmentDistribution ? (
              <>
                {" "}
                · {view.departmentDistribution.headcount} people ·{" "}
                {pct(view.departmentDistribution.exceedingPlusShare)} Exceeding or above
              </>
            ) : (
              " · showing only the teams you lead"
            )}
          </p>

          <h2 style={{ fontSize: 18, marginTop: 32 }}>Teams</h2>
          <table style={{ borderCollapse: "collapse", width: "100%" }}>
            <thead>
              <tr style={{ textAlign: "left", borderBottom: "2px solid #ddd" }}>
                <th style={{ padding: "8px 4px" }}>Team</th>
                <th style={{ padding: "8px 4px" }}>People</th>
                <th style={{ padding: "8px 4px" }}>Exceeding+</th>
                <th style={{ padding: "8px 4px" }}>Status</th>
              </tr>
            </thead>
            <tbody>
              {view.teams.map((t) => (
                <tr key={t.id} style={{ borderBottom: "1px solid #eee" }}>
                  <td style={{ padding: "8px 4px" }}>{t.name}</td>
                  <td style={{ padding: "8px 4px" }}>
                    {t.view.suppressed ? "—" : t.view.distribution.headcount}
                  </td>
                  <td style={{ padding: "8px 4px" }}>
                    {t.view.suppressed ? "—" : pct(t.view.distribution.exceedingPlusShare)}
                  </td>
                  <td style={{ padding: "8px 4px" }}>
                    {t.view.suppressed ? (
                      <span style={{ color: "#888" }}>
                        Hidden (
                        {t.view.reason === "BELOW_MIN_SIZE" ? "under 5 people" : "protects a smaller team"}
                        )
                      </span>
                    ) : t.flag?.flagged ? (
                      <strong style={{ color: "#8a4b00" }}>Flagged</strong>
                    ) : (
                      "Within guide"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <p style={{ color: "#888", fontSize: 13, marginTop: 24 }}>
            The guide is 40% rated Exceeding or above. Groups under 5 stay hidden, and a second group
            is hidden where one visible team would otherwise give the hidden one away. All data is
            made up.
          </p>
        </>
      )}
    </main>
  );
}
