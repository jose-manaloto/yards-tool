import { connection } from "next/server";
import { redirect } from "next/navigation";
import { AccessDeniedError, loadDepartmentView } from "@/lib/calibration";
import { getViewer } from "@/lib/session";
import { prisma } from "@/lib/db";
import { CalibrationView } from "./components/calibration-view";
import { Topbar } from "./components/topbar";

// Ratings are live data: render on request rather than at build time.
export const instant = false;

const CYCLE = "Q4 FY26";
const ROOT_DEPARTMENT = "Product department";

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
    view = await loadDepartmentView(viewer, CYCLE, ROOT_DEPARTMENT);
  } catch (err) {
    if (err instanceof AccessDeniedError) denied = err.message;
    else throw err;
  }

  return (
    <>
      <Topbar
        name={me ? `${me.firstName} ${me.lastName ?? ""}`.trim() : "unknown"}
        teamName={me?.team.name}
        role={viewer.role}
      />

      {denied || !view ? (
        <main className="wrap page">
          <section className="card">
            <p className="kicker">No access</p>
            <h1>{ROOT_DEPARTMENT}</h1>
            <p>{denied ?? "Nothing to show."}</p>
            <p className="note">
              Access comes from the org tree: you can see a team if you lead it, or lead a team above
              it. Switch to a team lead or a department leader to see the view.
            </p>
          </section>
        </main>
      ) : (
        <CalibrationView view={view} navRoot={view} />
      )}
    </>
  );
}
