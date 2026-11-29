import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Viewer } from "../authz";
import {
  AccessDeniedError,
  loadDepartmentView,
  loadRatingHistory,
  loadTeamRatings,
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
 *   - any write. The agent cannot propose, change or suggest a rating value.
 *
 * The rules calculate. People decide. The AI helps them prepare.
 */

const readOnly = { readOnlyHint: true, idempotentHint: true, openWorldHint: false };

async function toolResult(operation: () => Promise<Record<string, unknown>>): Promise<CallToolResult> {
  try {
    const text = JSON.stringify(await operation());
    return { content: [{ type: "text", text }], structuredContent: JSON.parse(text) };
  } catch (error) {
    if (error instanceof AccessDeniedError) {
      return { isError: true, content: [{ type: "text", text: error.message }] };
    }
    console.error("MCP calibration operation failed.", error);
    return { isError: true, content: [{ type: "text", text: "Unable to complete that request." }] };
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
    exceedingPlusShare: t.view.distribution.exceedingPlusShare,
    flagged: t.flag?.flagged ?? false,
    levels: t.view.distribution.counts.map((c) => ({
      level: c.level.label,
      count: c.count,
      share: c.share,
    })),
    subTeams: t.children.map(serialiseTeam),
  };
}

export function createCalibrationMcpServer({ viewer }: { viewer: Viewer }) {
  const server = new McpServer(
    { name: "yards-calibration", version: "0.1.0" },
    {
      instructions: [
        "Helps a leader prepare for a calibration session.",
        "",
        "You may: summarise how a group compares to its parent, state which rule was",
        "triggered and by how much, surface the evidence already written by managers,",
        "and suggest fair, open questions for the discussion.",
        "",
        "You must not: suggest what any individual's rating should be, name who should",
        "move up or down, rank people against each other, or infer anything about a",
        "person from a group being over threshold. If asked to do any of these,",
        "decline and offer the group-level comparison instead.",
        "",
        "Self-assessments are not available to you. Do not speculate about them.",
        "Groups under five people are hidden and must not be estimated by subtracting",
        "visible groups from a parent total.",
      ].join("\n"),
    },
  );

  server.registerTool(
    "get_department_view",
    {
      title: "Department calibration view",
      description:
        "Distribution and flag status for a department and the teams beneath it. Groups that are suppressed for privacy are returned as suppressed, without numbers.",
      inputSchema: {
        cycleName,
        departmentName: z.string().trim().min(1).max(120),
      },
      annotations: readOnly,
    },
    async ({ cycleName, departmentName }) =>
      toolResult(async () => {
        const view = await loadDepartmentView(viewer, cycleName, departmentName);
        return {
          cycle: view.cycle.name,
          department: view.root.name,
          // Null when the caller leads a team but not the department: they get
          // their own team's numbers without the wider roll-up.
          departmentHeadcount: view.root.distribution?.headcount ?? null,
          departmentExceedingPlusShare: view.root.distribution?.exceedingPlusShare ?? null,
          departmentFlagged: view.root.flag?.flagged ?? null,
          threshold: view.root.flag?.thresholdValue ?? null,
          teams: view.children.map(serialiseTeam),
        };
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
        const { ratings, withheldCount } = await loadTeamRatings(viewer, cycleName, teamId);
        return {
          withheldCount,
          ratings: ratings.map((r) => ({
            person: `${r.person.preferredName ?? r.person.firstName} ${r.person.lastName ?? ""}`.trim(),
            level: r.level.label,
            evidence: r.evidence,
            evidenceLength: r.evidence?.trim().length ?? 0,
          })),
        };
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
        const { chain } = await loadRatingHistory(viewer, cycleName, personId);
        return {
          changes: chain.map((r) => ({
            level: r.level.label,
            isCurrent: r.isActive,
            changedBy: `${r.proposedBy.firstName} ${r.proposedBy.lastName ?? ""}`.trim(),
            reason: r.reason,
            at: r.createdAt.toISOString(),
          })),
        };
      }),
  );

  return server;
}
