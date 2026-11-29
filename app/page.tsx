import { connection } from "next/server";
import { loadDepartmentView } from "@/lib/calibration";

// Ratings are live data: render on request rather than at build time.
export const instant = false;

function pct(n: number) {
  return `${Math.round(n * 100)}%`;
}

export default async function Home() {
  // Ratings are live data — opt this page out of prerendering.
  await connection();
  const view = await loadDepartmentView("Q4 FY26", "Product department");

  return (
    <main style={{ fontFamily: "system-ui, sans-serif", maxWidth: 760, margin: "0 auto", padding: 32 }}>
      <h1 style={{ marginBottom: 4 }}>{view.department.name}</h1>
      <p style={{ color: "#666", marginTop: 0 }}>
        {view.cycle.name} · {view.departmentDistribution.headcount} people ·{" "}
        {pct(view.departmentDistribution.exceedingPlusShare)} Exceeding or above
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
                    Hidden ({t.view.reason === "BELOW_MIN_SIZE" ? "under 5 people" : "protects a smaller team"})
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
        The guide is 40% rated Exceeding or above. Groups under 5 stay hidden, and a second group is
        hidden where one visible team would otherwise give the hidden one away. All data is made up.
      </p>
    </main>
  );
}
