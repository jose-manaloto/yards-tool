import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildOrgGraph,
  canChangePersonRating,
  canViewPersonRating,
  canViewTeamAggregate,
  canViewTeamFlag,
  isInReportingLineOf,
  teamAncestry,
  type Viewer,
} from "../lib/authz";

//  company
//   └── dept            leader: belle
//        ├── product    leader: mara      members: ana, beau
//        └── platform   leader: tomas     members: cleo
//
//  reporting: ana -> mara -> belle, beau -> mara, cleo -> tomas -> belle
const graph = buildOrgGraph(
  [
    { id: "belle", teamId: "dept", managerId: null },
    { id: "mara", teamId: "product", managerId: "belle" },
    { id: "tomas", teamId: "platform", managerId: "belle" },
    { id: "ana", teamId: "product", managerId: "mara" },
    { id: "beau", teamId: "product", managerId: "mara" },
    { id: "cleo", teamId: "platform", managerId: "tomas" },
  ],
  [
    { id: "company", parentTeamId: null, leaderId: null },
    { id: "dept", parentTeamId: "company", leaderId: "belle" },
    { id: "product", parentTeamId: "dept", leaderId: "mara" },
    { id: "platform", parentTeamId: "dept", leaderId: "tomas" },
  ],
);

const member = (id: string): Viewer => ({ personId: id, role: "MEMBER" });
const peopleAdmin: Viewer = { personId: "people-1", role: "PEOPLE_ADMIN" };

test("you can see your own rating", () => {
  assert.equal(canViewPersonRating(member("ana"), "ana", graph), true);
});

test("your manager can see your rating", () => {
  assert.equal(canViewPersonRating(member("mara"), "ana", graph), true);
});

test("your manager's manager can see your rating", () => {
  assert.equal(isInReportingLineOf("belle", "ana", graph), true);
  assert.equal(canViewPersonRating(member("belle"), "ana", graph), true);
});

test("a peer on the same team cannot see your rating", () => {
  assert.equal(canViewPersonRating(member("beau"), "ana", graph), false);
});

test("a leader of a sibling team cannot see your rating", () => {
  assert.equal(canViewPersonRating(member("tomas"), "ana", graph), false);
});

test("a report cannot see their manager's rating", () => {
  assert.equal(canViewPersonRating(member("ana"), "mara", graph), false);
});

test("PEOPLE_ADMIN can see anyone", () => {
  assert.equal(canViewPersonRating(peopleAdmin, "ana", graph), true);
  assert.equal(canViewPersonRating(peopleAdmin, "belle", graph), true);
});

test("an unknown subject is denied, not allowed by default", () => {
  assert.equal(canViewPersonRating(member("mara"), "ghost", graph), false);
});

test("nobody may change their own rating, including PEOPLE_ADMIN", () => {
  assert.equal(canChangePersonRating(member("ana"), "ana", graph), false);
  assert.equal(canChangePersonRating({ personId: "ana", role: "PEOPLE_ADMIN" }, "ana", graph), false);
});

test("a manager may change their report's rating", () => {
  assert.equal(canChangePersonRating(member("mara"), "ana", graph), true);
});

test("team ancestry walks to the root", () => {
  assert.deepEqual(teamAncestry("product", graph), ["product", "dept", "company"]);
});

test("a cycle in the team tree does not hang", () => {
  const cyclic = buildOrgGraph([], [
    { id: "a", parentTeamId: "b", leaderId: null },
    { id: "b", parentTeamId: "a", leaderId: null },
  ]);
  assert.deepEqual(teamAncestry("a", cyclic).sort(), ["a", "b"]);
});

test("a cycle in the reporting line does not hang", () => {
  const cyclic = buildOrgGraph(
    [
      { id: "x", teamId: "t", managerId: "y" },
      { id: "y", teamId: "t", managerId: "x" },
    ],
    [{ id: "t", parentTeamId: null, leaderId: null }],
  );
  assert.equal(isInReportingLineOf("z", "x", cyclic), false);
});

test("a department leader sees aggregates for teams beneath them", () => {
  assert.equal(canViewTeamAggregate(member("belle"), "product", graph), true);
  assert.equal(canViewTeamAggregate(member("belle"), "platform", graph), true);
});

test("a team lead cannot see a sibling team's aggregate", () => {
  assert.equal(canViewTeamAggregate(member("mara"), "platform", graph), false);
});

test("a team lead sees their own team but not the department above it", () => {
  assert.equal(canViewTeamAggregate(member("mara"), "product", graph), true);
  // Mara leads Product but not the department, so the department roll-up —
  // which covers people outside her line — stays closed to her.
  assert.equal(canViewTeamAggregate(member("mara"), "dept", graph), false);
});

test("an ordinary member sees no aggregates at all, including their own team", () => {
  // Membership is not leadership. Without this, every employee could read
  // their team's distribution, and their department's by walking upward.
  assert.equal(canViewTeamAggregate(member("ana"), "product", graph), false);
  assert.equal(canViewTeamAggregate(member("ana"), "dept", graph), false);
  assert.equal(canViewTeamAggregate(member("ana"), "company", graph), false);
});

// --- a flag is the agenda for the level above, not for the team itself ---

test("a team lead does not see their own team's flag", () => {
  // Mara can see Product's numbers, but not that the tool has flagged it:
  // the flag is Belle's agenda item, and showing it to Mara first invites
  // adjusting ratings before the conversation happens.
  assert.equal(canViewTeamAggregate(member("mara"), "product", graph), true);
  assert.equal(canViewTeamFlag(member("mara"), "product", graph), false);
});

test("the leader above the team does see its flag", () => {
  assert.equal(canViewTeamFlag(member("belle"), "product", graph), true);
  assert.equal(canViewTeamFlag(member("belle"), "platform", graph), true);
});

test("a leader of a sibling team sees no flag", () => {
  assert.equal(canViewTeamFlag(member("tomas"), "product", graph), false);
});

test("an ordinary member sees no flag", () => {
  assert.equal(canViewTeamFlag(member("ana"), "product", graph), false);
});

test("PEOPLE_ADMIN sees every flag", () => {
  assert.equal(canViewTeamFlag(peopleAdmin, "product", graph), true);
});

test("nobody sees a flag on the root, which has no level above it", () => {
  assert.equal(canViewTeamFlag(member("belle"), "company", graph), false);
});

test("seeing a team's numbers does not imply seeing its flag", () => {
  // The guide line, the "Within guide" chip and the threshold text are all
  // derived from the flag rather than from the threshold constant, so this
  // asymmetry is what keeps them hidden. Mara gets the numbers; she does not
  // get the line they are measured against.
  assert.equal(canViewTeamAggregate(member("mara"), "product", graph), true);
  assert.equal(canViewTeamFlag(member("mara"), "product", graph), false);

  // Belle gets both, so the markers and chips appear for her.
  assert.equal(canViewTeamAggregate(member("belle"), "product", graph), true);
  assert.equal(canViewTeamFlag(member("belle"), "product", graph), true);
});
