import { connection } from "next/server";
import { redirect } from "next/navigation";
import {
  AccessDeniedError,
  loadAssistantBrief,
  loadDepartmentView,
  loadTeamForChange,
  loadTeamTreeView,
} from "@/lib/calibration";
import { summarise } from "@/lib/assistant";
import { getViewer } from "@/lib/session";
import { prisma } from "@/lib/db";
import { CalibrationView } from "../../components/calibration-view";
import { AssistantPanel } from "../../components/assistant-panel";
import { PeopleSection } from "../../components/people-section";
import { Topbar } from "../../components/topbar";

export const instant = false;

const CYCLE = "Q4 FY26";
const ROOT_DEPARTMENT = "Product department";

export default async function TeamPage({ params }: PageProps<"/team/[teamId]">) {
  await connection();

  const { teamId } = await params;
  const viewer = await getViewer();
  if (!viewer) redirect("/sign-in");

  const me = await prisma.person.findUnique({
    where: { id: viewer.personId },
    select: { firstName: true, lastName: true, team: { select: { name: true } } },
  });

  let view: Awaited<ReturnType<typeof loadTeamTreeView>> | null = null;
  let navRoot: Awaited<ReturnType<typeof loadDepartmentView>> | null = null;
  let teamForChange: Awaited<ReturnType<typeof loadTeamForChange>> | null = null;
  let assistant: ReturnType<typeof summarise> | null = null;
  let denied: string | null = null;

  try {
    // The sidebar always shows the whole department the viewer may see, so
    // navigation does not collapse as you drill into a squad.
    [view, navRoot] = await Promise.all([
      loadTeamTreeView(viewer, CYCLE, teamId),
      loadDepartmentView(viewer, CYCLE, ROOT_DEPARTMENT),
    ]);

    // People are listed on a team, not on a department: a department's own
    // page is about how its teams compare, not about individuals.
    if (view.root.kind === "TEAM") {
      teamForChange = await loadTeamForChange(viewer, CYCLE, teamId);

      // The brief is unavailable for groups too small to summarise, which is
      // the same rule that hides their distribution.
      try {
        const brief = await loadAssistantBrief(viewer, CYCLE, teamId);
        assistant = summarise({
          teamName: brief.team.name,
          parentName: brief.parentName,
          distribution: brief.distribution,
          flag: brief.flag,
          parentComparison: brief.parentComparison,
          evidence: brief.evidence,
          recentChanges: brief.recentChanges,
        });
      } catch (err) {
        if (!(err instanceof AccessDeniedError)) throw err;
      }
    }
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

      {denied || !view || !navRoot ? (
        <main className="wrap page">
          <section className="card">
            <p className="kicker">No access</p>
            <h1>Not available</h1>
            <p>{denied ?? "Nothing to show."}</p>
            <p className="note">
              Access comes from the org tree: you can see a team if you lead it, or lead a team above
              it.
            </p>
          </section>
        </main>
      ) : (
        <CalibrationView
          view={view}
          navRoot={navRoot}
          assistant={
            assistant ? (
              <AssistantPanel answer={assistant} showsFlag={view.root.flag !== null} />
            ) : null
          }
          people={teamForChange ? <PeopleSection data={teamForChange} /> : null}
        />
      )}
    </>
  );
}
