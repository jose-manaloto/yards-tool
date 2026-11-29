import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applySuppression,
  canPublishParentTotal,
  computeDistribution,
  descendantsOf,
  evaluateFlag,
  rollUp,
  type CountedRating,
  type LevelKey,
  type OrgNode,
} from "../lib/rules";

function ratings(spec: Partial<Record<LevelKey, number>>, prefix = "p"): CountedRating[] {
  const out: CountedRating[] = [];
  let i = 0;
  for (const [levelKey, count] of Object.entries(spec)) {
    for (let n = 0; n < (count ?? 0); n++) {
      out.push({ personId: `${prefix}-${i++}`, levelKey: levelKey as LevelKey });
    }
  }
  return out;
}

test("distribution counts every level, including empty bands", () => {
  const d = computeDistribution("t", ratings({ EXCEPTIONAL: 1, EXCEEDING: 3, STRONG: 4 }));
  assert.equal(d.headcount, 8);
  assert.equal(d.counts.length, 5);
  assert.equal(d.counts.find((c) => c.level.key === "BELOW")?.count, 0);
});

test("the brief's Product team: 8 people, 50% Exceeding+, flagged", () => {
  const d = computeDistribution("product", ratings({ EXCEPTIONAL: 1, EXCEEDING: 3, STRONG: 4 }));
  assert.equal(d.headcount, 8);
  assert.equal(d.exceedingPlusCount, 4);
  assert.equal(d.exceedingPlusShare, 0.5);
  assert.equal(evaluateFlag(d).flagged, true);
});

test("more than 60% rated Below flags the group", () => {
  const d = computeDistribution("t", ratings({ BELOW: 4, DEVELOPING: 1, STRONG: 1 }));
  const f = evaluateFlag(d);
  assert.equal(f.flagged, true);
  assert.equal(f.triggered.length, 1);
  assert.equal(f.triggered[0].ruleKey, "BELOW_OVER_THRESHOLD");
  assert.equal(f.triggered[0].count, 4);
});

test("exactly 60% Below is within guidance, like the upper rule", () => {
  const d = computeDistribution("t", ratings({ BELOW: 6, STRONG: 4 }));
  assert.equal(evaluateFlag(d).flagged, false);
});

test("Developing does not count toward the Below rule", () => {
  // A team of new starters rated Developing is not the same as a team
  // rated Below, so only the lowest level counts.
  const d = computeDistribution("t", ratings({ DEVELOPING: 7, STRONG: 3 }));
  assert.equal(evaluateFlag(d).flagged, false);
});

test("the two rules cannot both fire: over 40% and over 60% exceeds the group", () => {
  // Exceeding+ needs more than 40% and Below more than 60%, which together
  // need more than 100% of the group. Worth pinning: a future third rule
  // could overlap, and the engine already returns a list rather than one.
  const polarised = computeDistribution("t", ratings({ EXCEPTIONAL: 7, BELOW: 11 }));
  const f = evaluateFlag(polarised);
  assert.equal(f.triggered.length, 1, "18 people: 39% Exceeding+, 61% Below");
  assert.equal(f.triggered[0].ruleKey, "BELOW_OVER_THRESHOLD");
});

test("a rule firing reports the count and share it was computed from", () => {
  const d = computeDistribution("t", ratings({ EXCEPTIONAL: 1, EXCEEDING: 3, STRONG: 4 }));
  const t = evaluateFlag(d).triggered[0];
  assert.equal(t.count, 4);
  assert.equal(t.computedValue, 0.5);
  assert.equal(t.thresholdValue, 0.4);
});

test("exactly 40% is within guidance, not over it", () => {
  const d = computeDistribution("t", ratings({ EXCEEDING: 4, STRONG: 6 }));
  assert.equal(d.exceedingPlusShare, 0.4);
  assert.equal(evaluateFlag(d).flagged, false);
});

test("just over 40% flags", () => {
  const d = computeDistribution("t", ratings({ EXCEEDING: 41, STRONG: 59 }));
  assert.equal(evaluateFlag(d).flagged, true);
});

test("an empty group never flags and never divides by zero", () => {
  const d = computeDistribution("t", []);
  assert.equal(d.exceedingPlusShare, 0);
  assert.equal(evaluateFlag(d).flagged, false);
});

test("an unknown level throws rather than being silently miscounted", () => {
  assert.throws(
    () => computeDistribution("t", [{ personId: "x", levelKey: "OUTSTANDING" as LevelKey }]),
    /Unknown rating level/,
  );
});

const ORG: OrgNode[] = [
  { id: "co", name: "Company", kind: "COMPANY", parentId: null },
  { id: "tech", name: "Tech", kind: "DEPARTMENT", parentId: "co" },
  { id: "app", name: "App", kind: "TEAM", parentId: "tech" },
  { id: "backend", name: "Backend", kind: "TEAM", parentId: "tech" },
  { id: "frontend", name: "Frontend", kind: "TEAM", parentId: "tech" },
];

test("descendants walks the whole subtree, not just direct children", () => {
  assert.deepEqual(descendantsOf("co", ORG).map((n) => n.id).sort(), [
    "app",
    "backend",
    "frontend",
    "tech",
  ]);
  assert.deepEqual(descendantsOf("app", ORG), []);
});

test("roll-up aggregates descendants, and department equals the sum of its teams", () => {
  const byNode = new Map<string, CountedRating[]>([
    ["app", ratings({ EXCEEDING: 2, STRONG: 4 }, "a")],
    ["backend", ratings({ EXCEPTIONAL: 1, STRONG: 5 }, "b")],
    ["frontend", ratings({ STRONG: 3, DEVELOPING: 2 }, "f")],
  ]);

  const tech = rollUp("tech", ORG, byNode);
  assert.equal(tech.headcount, 17);
  assert.equal(tech.exceedingPlusCount, 3);

  const sum = ["app", "backend", "frontend"]
    .map((id) => computeDistribution(id, byNode.get(id)!))
    .reduce((acc, d) => acc + d.exceedingPlusCount, 0);
  assert.equal(tech.exceedingPlusCount, sum);
});

test("a cycle in the org tree does not hang the walk", () => {
  const cyclic: OrgNode[] = [
    { id: "a", name: "A", kind: "DEPARTMENT", parentId: "b" },
    { id: "b", name: "B", kind: "DEPARTMENT", parentId: "a" },
  ];
  assert.deepEqual(descendantsOf("a", cyclic).map((n) => n.id), ["b"]);
});

test("groups under five are suppressed", () => {
  const result = applySuppression([
    computeDistribution("small", ratings({ STRONG: 4 }, "s")),
    computeDistribution("big1", ratings({ STRONG: 10 }, "b1")),
    computeDistribution("big2", ratings({ STRONG: 10 }, "b2")),
  ]);
  const small = result.find((r) => (r.suppressed ? r.nodeId === "small" : false));
  assert.equal(small?.suppressed, true);
  assert.equal(result.filter((r) => !r.suppressed).length, 2);
});

test("a lone visible sibling is suppressed too, so the hidden group cannot be derived", () => {
  // Without sibling suppression, big's numbers plus the parent total would
  // reveal small's distribution by subtraction.
  const result = applySuppression([
    computeDistribution("small", ratings({ STRONG: 3 }, "s")),
    computeDistribution("big", ratings({ STRONG: 10 }, "b")),
  ]);
  assert.equal(result.every((r) => r.suppressed), true);
  const big = result.find((r) => r.suppressed && r.nodeId === "big");
  assert.equal(big?.suppressed && big.reason, "SIBLING_RESIDUAL");
});

test("nothing is suppressed when every group is large enough", () => {
  const result = applySuppression([
    computeDistribution("a", ratings({ STRONG: 6 }, "a")),
    computeDistribution("b", ratings({ STRONG: 7 }, "b")),
  ]);
  assert.equal(result.some((r) => r.suppressed), false);
});

test("two small siblings stay suppressed and are not merged", () => {
  // Both under 5. Neither may be shown, and suppressing one must not cascade
  // into revealing the other.
  const result = applySuppression([
    computeDistribution("a", ratings({ STRONG: 3 }, "a")),
    computeDistribution("b", ratings({ STRONG: 2 }, "b")),
  ]);
  assert.equal(result.every((r) => r.suppressed), true);
});

// --- parent totals must not give away the children hidden beneath them ---

test("a parent with no hidden children may publish its total", () => {
  const children = [
    computeDistribution("a", ratings({ STRONG: 6 }, "a")),
    computeDistribution("b", ratings({ STRONG: 7 }, "b")),
  ];
  assert.equal(
    canPublishParentTotal({
      parentHeadcount: 15,
      ownHeadcount: 2,
      childDistributions: children,
      suppressedChildIds: new Set(),
    }),
    true,
  );
});

test("a parent with one hidden child must withhold its total", () => {
  // 10 total, 2 direct, 5 visible -> the hidden group is exactly 3.
  const children = [
    computeDistribution("big", ratings({ STRONG: 5 }, "b")),
    computeDistribution("small", ratings({ STRONG: 3 }, "s")),
  ];
  assert.equal(
    canPublishParentTotal({
      parentHeadcount: 10,
      ownHeadcount: 2,
      childDistributions: children,
      suppressedChildIds: new Set(["small"]),
    }),
    false,
  );
});

test("the Platform case: 7 people, 2 direct, two hidden squads totalling 5", () => {
  // Residual is 5, which is itself minGroupSize, so publishing the total
  // reveals nothing a group of that size would not already reveal.
  const children = [
    computeDistribution("infra", ratings({ STRONG: 3 }, "i")),
    computeDistribution("data", ratings({ STRONG: 2 }, "d")),
  ];
  assert.equal(
    canPublishParentTotal({
      parentHeadcount: 7,
      ownHeadcount: 2,
      childDistributions: children,
      suppressedChildIds: new Set(["infra", "data"]),
    }),
    true,
  );
});

test("a tiny residual across two hidden children still withholds the total", () => {
  // Residual of 3 over two groups leaves only 2/1 — too narrow.
  const children = [
    computeDistribution("x", ratings({ STRONG: 2 }, "x")),
    computeDistribution("y", ratings({ STRONG: 1 }, "y")),
  ];
  assert.equal(
    canPublishParentTotal({
      parentHeadcount: 5,
      ownHeadcount: 2,
      childDistributions: children,
      suppressedChildIds: new Set(["x", "y"]),
    }),
    false,
  );
});

test("a large residual is publishable however many groups it covers", () => {
  const children = [
    computeDistribution("x", ratings({ STRONG: 4 }, "x")),
    computeDistribution("y", ratings({ STRONG: 4 }, "y")),
  ];
  assert.equal(
    canPublishParentTotal({
      parentHeadcount: 20,
      ownHeadcount: 2,
      childDistributions: children,
      suppressedChildIds: new Set(["x", "y"]),
    }),
    true,
  );
});

test("an only child below the minimum is suppressed without cascading", () => {
  const result = applySuppression([computeDistribution("only", ratings({ STRONG: 2 }, "o"))]);
  assert.equal(result.length, 1);
  assert.equal(result[0].suppressed, true);
});
