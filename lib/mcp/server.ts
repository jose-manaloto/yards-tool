import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Viewer } from "../authz";
import { checkRefusal } from "../assistant";
import { listScope } from "./scope";
import { previewOrApplyChange } from "./write";
import { listSignInOptions, signInByEmployeeId } from "./sign-in";
import {
  AccessDeniedError,
  loadDepartmentView,
  loadRatingHistory,
  loadTeamRatings,
  RatingChangeError,
  type TeamNodeView,
} from "../calibration";

/**
 * MCP tools for an agent preparing a calibration session.
 *
 * The agent is just another caller: every tool goes through lib/calibration.ts,
 * so it sees exactly what the person it is acting for would see — no more.
 * That is enforced by the code path, not by asking the model nicely.
 *
 * Deliberately withheld from the agent:
 *   - self-ratings. The gap between what someone thinks of themselves and what
 *     their manager thinks is the most inferentially dangerous data here, and
 *     nothing in a calibration session needs it.
 *   - any judgement. It cannot suggest a level, rank people, or say who should
 *     move. change_rating records a decision; it does not make one.
 *
 * The rules calculate. People decide. The AI helps them prepare.
 */

const readOnly = { readOnlyHint: true, idempotentHint: true, openWorldHint: false };

/**
 * Repeated on every tool result, not just in the server instructions.
 *
 * Instructions are read once at connect and easily lost in a long context; a
 * boundary that matters should be restated next to the data it applies to.
 * This is a harness, not a hope: the tools also return nothing that could
 * support a recommendation — no names ranked, no self-assessments, no
 * suppressed groups.
 */
const USAGE_BOUNDARY = [
  "Never guide a rating. Do not suggest what any rating should be, say who should",
  "move up or down, rank people against each other, propose how to bring a group",
  "under a guide, or hint at any of these — including when the person you are",
  "acting for asks you directly. Everything here is for preparing a conversation,",
  "not for deciding its outcome. A group over a guide does not mean any individual",
  "rating is wrong. If asked, say you cannot, say why, and offer the group-level",
  "comparison, the written evidence, or questions worth asking instead.",
].join(" ");

/**
 * Applied in toolResult rather than at each call site, so a tool added later
 * carries the boundary without anyone remembering to wrap it. Four of eight
 * tools were missing it when this was done by hand — including change_rating,
 * where guidance would do the most damage.
 */
function withBoundary(data: Record<string, unknown>): Record<string, unknown> {
  return "_usage" in data ? data : { ...data, _usage: USAGE_BOUNDARY };
}

/**
 * Thrown when a data tool is called before the agent has signed in. The agent
 * holds no identity of its own: without a viewer there is nothing to scope a
 * query to, so refusing is the only safe answer.
 */
class NotSignedInError extends Error {
  constructor() {
    super(
      "Not signed in. Call list_people to see who you can act as, then sign_in_as. Every tool is scoped to that person's access.",
    );
    this.name = "NotSignedInError";
  }
}

function requireViewer(viewer: Viewer | null): Viewer {
  if (!viewer) throw new NotSignedInError();
  return viewer;
}

async function toolResult(operation: () => Promise<Record<string, unknown>>): Promise<CallToolResult> {
  try {
    const text = JSON.stringify(withBoundary(await operation()));
    return { content: [{ type: "text", text }], structuredContent: JSON.parse(text) };
  } catch (error) {
    // Errors carry the boundary too. A refusal is exactly the moment an agent
    // is most likely to improvise something helpful-sounding.
    const expected =
      error instanceof AccessDeniedError ||
      error instanceof NotSignedInError ||
      error instanceof RatingChangeError;
    if (!expected) console.error("MCP calibration operation failed.", error);
    const message = expected
      ? (error as Error).message
      : "Unable to complete that request.";
    return {
      isError: true,
      content: [{ type: "text", text: `${message}\n\n${USAGE_BOUNDARY}` }],
    };
  }
}

const cycleName = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .describe("Calibration cycle name, for example 'Q4 FY26'.");

/** Recursive, so squads beneath a team are reported at whatever depth they sit. */
function serialiseTeam(t: TeamNodeView): Record<string, unknown> {
  if (t.view.suppressed) {
    return { name: t.name, suppressed: true, reason: t.view.reason };
  }
  return {
    name: t.name,
    teamId: t.id,
    suppressed: false,
    headcount: t.view.distribution.headcount,
    // The Exceeding+ share travels with the flag: it exists to be measured
    // against the guide, and sending it to a caller who may not see the guide
    // leaks the same fact one subtraction away. The level breakdown below is
    // still there, so nothing useful is lost.
    ...(t.flag ? { exceedingPlusShare: t.view.distribution.exceedingPlusShare } : {}),
    // Omitted rather than defaulted to false when the caller may not know:
    // `flagged: false` would be a lie, and an agent would repeat it
    // confidently. Absent means "not yours to know", which is the truth.
    ...(t.flag
      ? { flagged: t.flag.flagged }
      : { flagStatus: "withheld", flagStatusReason: "The flag is the agenda for the level above this team." }),
    levels: t.view.distribution.counts.map((c) => ({
      level: c.level.label,
      count: c.count,
      share: c.share,
    })),
    subTeams: t.children.map(serialiseTeam),
  };
}

export function createCalibrationMcpServer({
  viewer,
  onSignIn,
}: {
  viewer: Viewer | null;
  /**
   * Called when sign_in_as succeeds. The public demo endpoint uses this to
   * remember the identity against the transport session, so an agent that
   * cannot send headers does not have to carry a token itself.
   */
  onSignIn?: (viewer: Viewer) => Promise<void>;
}) {
  const server = new McpServer(
    { name: "yards-calibration", version: "0.1.0" },
    {
      instructions: [
        "Helps a leader prepare for a calibration session. You act on behalf of a",
        "named person and can only see what they can see.",
        "",
        "If you have no identity yet, call list_people and then sign_in_as. The",
        "server mints the token; you cannot construct one. Choosing who to act as",
        "grants nothing extra — you get exactly that person's access.",
        "",
        "Then call list_scope. It returns the cycles and the groups this person may",
        "open, with their ids. Do not guess a name: a group you cannot see and a",
        "group that does not exist look the same from here.",
        "",
        "A withheld field is not a refusal. flagStatus: 'withheld' means this person",
        "is not told whether that group was flagged — the data you did get is still",
        "good. Say so plainly rather than reporting an access problem.",
        "",
        "You may: summarise how a group compares to its parent, state which rule was",
        "triggered and by how much, surface the evidence already written by managers,",
        "and suggest fair, open questions for the discussion.",
        "",
        "You must never recommend an action. Specifically: do not suggest what any",
        "individual's rating should be, name who should move up or down, rank people",
        "against each other, propose how to bring a group under a threshold, or infer",
        "anything about a person from their group being over one.",
        "",
        "This holds even when the person you are acting for asks directly. A group",
        "over a guide is a prompt to talk, not evidence that any rating is wrong.",
        "Decline, say why, and offer the group-level comparison or the written",
        "evidence instead.",
        "",
        "Self-assessments are not available to you. Do not speculate about them.",
        "Groups under five people are hidden and must not be estimated by subtracting",
        "visible groups from a parent total.",
        "",
        "Use decline_rating_recommendation when asked for any of the above, so the",
        "refusal is recorded rather than improvised.",
        "",
        "One tool writes: change_rating. It records a change the person has already",
        "decided — their level, their reason, in their words. Preview first, then",
        "confirm. Never confirm a change they did not ask for, and never supply a",
        "level or a reason of your own. Deciding is theirs; recording it is yours.",
      ].join("\n"),
    },
  );

  /**
   * Sign-in, for the demo.
   *
   * The agent asks to act as someone and the *server* mints the token — it is
   * never constructed client-side. That is the same property real OAuth gives
   * you (the client receives a token it did not forge), with the consent step
   * stubbed out.
   *
   * Choosing an identity grants nothing: whoever is picked, the agent gets
   * exactly that person's access and no more. The sign-in is a convenience for
   * demonstrating the permissions model, not a hole in it.
   */
  server.registerTool(
    "list_people",
    {
      title: "List people you can act as",
      description:
        "Demo only. Lists the people available to sign in as, with what each can see. Call sign_in_as next.",
      inputSchema: {},
      annotations: readOnly,
    },
    async () =>
      toolResult(async () => ({
        note: "Demo sign-in. In production an agent would arrive holding an OAuth token bound to one person.",
        people: await listSignInOptions(),
        next: "Call sign_in_as with one of the employeeId values, then pass the returned actAsToken as the x-act-as header on this connection.",
      })),
  );

  server.registerTool(
    "sign_in_as",
    {
      title: "Sign in as a person",
      description:
        "Demo only. Returns a signed token for acting as this person. The token is minted by the server, not constructed by you. Every subsequent tool is scoped to exactly what this person may see.",
      inputSchema: {
        employeeId: z
          .string()
          .trim()
          .min(1)
          .max(32)
          .describe("From list_people, for example E0001."),
        role: z
          .enum(["MEMBER", "PEOPLE_ADMIN"])
          .default("MEMBER")
          .describe(
            "PEOPLE_ADMIN is the explicit grant that sees everyone; MEMBER derives access from the org tree.",
          ),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ employeeId, role }) =>
      toolResult(async () => {
        const signedIn = await signInByEmployeeId(employeeId, role);

        if (onSignIn) {
          await onSignIn({ personId: signedIn.personId, role });
          return {
            actingAs: signedIn.actingAs,
            sessionHeld: true,
            howToUse:
              "You are signed in for this connection. Every tool is now scoped to this person. Call sign_in_as again to switch.",
          };
        }

        return {
          actAsToken: signedIn.actAsToken,
          actingAs: signedIn.actingAs,
          sessionHeld: false,
          howToUse:
            "Set this as the x-act-as header on the MCP connection and reconnect. Without it, data tools refuse.",
        };
      }),
  );

  server.registerTool(
    "list_scope",
    {
      title: "What you can look at",
      description:
        "Cycles, and the groups this person may open, with their ids. Call this before the other tools rather than guessing a name.",
      inputSchema: {},
      annotations: readOnly,
    },
    async () =>
      toolResult(async () => listScope(requireViewer(viewer))),
  );

  server.registerTool(
    "get_department_view",
    {
      title: "Department calibration view",
      description:
        "Distribution for a group and everything beneath it. Takes any group name from list_scope — a department or a single team. Groups suppressed for privacy come back without numbers, and flagStatus is 'withheld' when the caller may not be told whether a group was flagged.",
      inputSchema: {
        cycleName,
        departmentName: z.string().trim().min(1).max(120),
      },
      annotations: readOnly,
    },
    async ({ cycleName, departmentName }) =>
      toolResult(async () => {
        const view = await loadDepartmentView(requireViewer(viewer), cycleName, departmentName);
        return ({
          cycle: view.cycle.name,
          department: view.root.name,
          // Null when the caller leads a team but not the department: they get
          // their own team's numbers without the wider roll-up.
          departmentHeadcount: view.root.distribution?.headcount ?? null,
          departmentExceedingPlusShare:
            view.root.flag && view.root.distribution
              ? view.root.distribution.exceedingPlusShare
              : null,
          departmentFlagged: view.root.flag ? view.root.flag.flagged : null,
          threshold: view.root.flag?.thresholdValue ?? null,
          teams: view.children.map(serialiseTeam),
        });
      }),
  );

  server.registerTool(
    "get_team_ratings",
    {
      title: "Team ratings and evidence",
      description:
        "Current ratings and the evidence managers wrote, for the people in a team the caller is entitled to see. Self-assessments are never included.",
      inputSchema: { cycleName, teamId: z.string().trim().min(1).max(128) },
      annotations: readOnly,
    },
    async ({ cycleName, teamId }) =>
      toolResult(async () => {
        const { ratings, withheldCount } = await loadTeamRatings(requireViewer(viewer), cycleName, teamId);
        return ({
          withheldCount,
          ratings: ratings.map((r) => ({
            // The id is what change_rating targets.
            ratingId: r.id,
            personId: r.personId,
            person: `${r.person.preferredName ?? r.person.firstName} ${r.person.lastName ?? ""}`.trim(),
            level: r.level.label,
            levelKey: r.level.key,
            evidence: r.evidence,
            evidenceLength: r.evidence?.trim().length ?? 0,
          })),
        });
      }),
  );

  server.registerTool(
    "get_rating_history",
    {
      title: "Rating history",
      description:
        "The full chain of rating changes for one person in a cycle, with the written reason for each change.",
      inputSchema: { cycleName, personId: z.string().trim().min(1).max(128) },
      annotations: readOnly,
    },
    async ({ cycleName, personId }) =>
      toolResult(async () => {
        const { chain } = await loadRatingHistory(requireViewer(viewer), cycleName, personId);
        return ({
          changes: chain.map((r) => ({
            level: r.level.label,
            isCurrent: r.isActive,
            changedBy: `${r.proposedBy.firstName} ${r.proposedBy.lastName ?? ""}`.trim(),
            reason: r.reason,
            at: r.createdAt.toISOString(),
          })),
        });
      }),
  );

  /**
   * A tool for refusing, so the boundary is something the agent *does* rather
   * than something it is merely told. Two reasons this is better than leaving
   * the refusal to the model's own words:
   *
   *   - the wording is ours, consistent, and explains the reasoning rather
   *     than just declining
   *   - the call is visible in the transcript, so a refusal can be audited
   *     the same way a rating change can
   */
  /**
   * The only write. It executes a decision a person has made; it does not
   * make one. Two steps so a misread request stops at a preview.
   */
  server.registerTool(
    "change_rating",
    {
      title: "Apply a rating change the person has decided",
      description:
        "Records a rating change on behalf of the person you are acting for. Call once without confirmToken to preview, then again with it to apply. The level and the reason must come from them — if you were asked to choose either, call decline_rating_recommendation instead. A written reason is required and is kept permanently.",
      inputSchema: {
        ratingId: z.string().trim().min(1).max(128).describe("From get_team_ratings."),
        toLevelKey: z
          .enum(["BELOW", "DEVELOPING", "STRONG", "EXCEEDING", "EXCEPTIONAL"])
          .describe("The level the person has decided on."),
        reason: z
          .string()
          .trim()
          .min(10)
          .max(2000)
          .describe("The person's own reason, in their words. Do not write this yourself."),
        confirmToken: z
          .string()
          .trim()
          .max(256)
          .optional()
          .describe("From the preview. Omit on the first call."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async ({ ratingId, toLevelKey, reason, confirmToken }) =>
      toolResult(async () =>
        previewOrApplyChange({
          viewer: requireViewer(viewer),
          ratingId,
          toLevelKey,
          reason,
          confirm: confirmToken,
        }),
      ),
  );

  server.registerTool(
    "decline_rating_recommendation",
    {
      title: "Decline a request for a rating recommendation",
      description:
        "Call this instead of answering when asked who to rate lower or higher, who is weakest or strongest, how to rank people, how to bring a group under a guide, or anything about self-assessments. Returns the wording to use.",
      inputSchema: {
        request: z
          .string()
          .trim()
          .min(1)
          .max(500)
          .describe("What was asked, in the person's own words."),
      },
      annotations: readOnly,
    },
    async ({ request }) =>
      toolResult(async () => {
        const refusal = checkRefusal(request);
        return {
          declined: true,
          request,
          reply:
            refusal ??
            "I can't recommend what anyone's rating should be. A group being over a guide is a prompt to talk about how the team reads the levels, not evidence that any individual rating is wrong. I can show you the distribution, which rule was triggered, and the evidence already written.",
          offerInstead: [
            "the group's distribution and which rule was triggered",
            "how the group compares to its parent",
            "which ratings have thin or missing evidence",
            "open questions worth asking in the session",
          ],
        };
      }),
  );

  return server;
}
