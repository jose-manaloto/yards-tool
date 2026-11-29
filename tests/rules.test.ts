import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applySuppression,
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

test("an only child below the minimum is suppressed without cascading", () => {
  const result = applySuppression([computeDistribution("only", ratings({ STRONG: 2 }, "o"))]);
  assert.equal(result.length, 1);
  assert.equal(result[0].suppressed, true);
});
