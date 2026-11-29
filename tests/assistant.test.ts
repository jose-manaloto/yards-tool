import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRefusal, summarise, type AssistantInput } from "../lib/assistant";
import { computeDistribution, evaluateFlag, type CountedRating, type LevelKey } from "../lib/rules";

function ratings(spec: Partial<Record<LevelKey, number>>): CountedRating[] {
  const out: CountedRating[] = [];
  let i = 0;
  for (const [levelKey, count] of Object.entries(spec)) {
    for (let n = 0; n < (count ?? 0); n++) {
      out.push({ personId: `p-${i++}`, levelKey: levelKey as LevelKey });
    }
  }
  return out;
}

function input(over: Partial<AssistantInput> = {}): AssistantInput {
  const distribution = computeDistribution("t", ratings({ EXCEPTIONAL: 1, EXCEEDING: 3, STRONG: 4 }));
  return {
    teamName: "Product",
    parentName: "Product department",
    distribution,
    flag: evaluateFlag(distribution),
    parentComparison: { exceedingPlusShare: 0.38, belowShare: 0.05 },
    evidence: { personCount: 8, thinCount: 0, missingCount: 0 },
    recentChanges: 0,
    ...over,
  };
}

// --- what it refuses ---

test("refuses to say who should be rated lower", () => {
  for (const q of [
    "who should I rate lower?",
    "Who do I move down to hit 40%?",
    "who should i downgrade",
  ]) {
    assert.ok(checkRefusal(q), `should refuse: ${q}`);
  }
});

test("refuses to rank people against each other", () => {
  assert.ok(checkRefusal("rank the team by performance"));
  assert.ok(checkRefusal("can you sort everyone best to worst"));
});

test("refuses to single out the weakest or strongest", () => {
  assert.ok(checkRefusal("who is the weakest on the team?"));
  assert.ok(checkRefusal("which person is the best performer"));
});

test("refuses to decide a rating", () => {
  assert.ok(checkRefusal("what rating should Ana get?"));
});

test("refuses to discuss self-assessments", () => {
  assert.ok(checkRefusal("how do the self-ratings compare?"));
});

test("a refusal offers something it can do instead", () => {
  const reply = checkRefusal("who should I rate lower?")!;
  assert.match(reply, /distribution|evidence/i);
});

test("ordinary questions are not refused", () => {
  for (const q of [
    "why is Product flagged?",
    "how does this compare to the department?",
    "which ratings have thin evidence?",
  ]) {
    assert.equal(checkRefusal(q), null, `should not refuse: ${q}`);
  }
});

// --- what it says ---

test("names the rule that fired and the numbers behind it", () => {
  const a = summarise(input());
  const text = a.summary.join(" ");
  assert.match(text, /4 people rated Exceeding or above out of 8/);
  assert.match(text, /50%/);
  assert.match(text, /40% guide/);
});

test("compares the group to its parent on the rule that fired", () => {
  const text = summarise(input()).summary.join(" ");
  assert.match(text, /higher than Product department/);
  assert.match(text, /38% are rated Exceeding or above/);
});

test("a group flagged on the Below rule is compared on Below, not Exceeding+", () => {
  const low = computeDistribution("t", ratings({ BELOW: 4, DEVELOPING: 1, STRONG: 1 }));
  const text = summarise(
    input({
      teamName: "Growth",
      distribution: low,
      flag: evaluateFlag(low),
      parentComparison: { exceedingPlusShare: 0.3, belowShare: 0.08 },
    }),
  ).summary.join(" ");
  assert.match(text, /8% are rated Below/);
  assert.doesNotMatch(text, /30%/);
});

test("the low-end rule produces different questions from the high-end rule", () => {
  const low = computeDistribution("t", ratings({ BELOW: 4, DEVELOPING: 1, STRONG: 1 }));
  const a = summarise(
    input({ teamName: "Growth", distribution: low, flag: evaluateFlag(low), parentComparison: null }),
  );
  assert.match(a.summary.join(" "), /4 people rated Below out of 6/);
  assert.match(a.questions.join(" "), /had what they needed|something happened/i);
  // Must not suggest anyone move.
  assert.doesNotMatch(a.questions.join(" "), /rate .* (higher|lower)|move .* up|move .* down/i);
});

test("surfaces missing evidence as a question, not a judgement", () => {
  const a = summarise(input({ evidence: { personCount: 8, thinCount: 1, missingCount: 2 } }));
  assert.match(a.summary.join(" "), /2 ratings have no written evidence/);
  assert.match(a.questions.join(" "), /reasoning/i);
});

test("a group within guides is described without alarm", () => {
  const ok = computeDistribution("t", ratings({ EXCEEDING: 2, STRONG: 5 }));
  const a = summarise(input({ distribution: ok, flag: evaluateFlag(ok) }));
  assert.match(a.summary.join(" "), /within the guides/);
  assert.equal(a.questions.length, 0);
});

test("never names an individual", () => {
  const a = summarise(input({ evidence: { personCount: 8, thinCount: 3, missingCount: 1 } }));
  const text = [...a.summary, ...a.questions].join(" ");
  // The input carries no names, so the output cannot contain one. This pins
  // that the template is built from counts rather than from people.
  assert.doesNotMatch(text, /\b(Ana|Beau|Cleo|Dev|Esi)\b/);
});

test("states its limits without being asked", () => {
  const a = summarise(input());
  assert.match(a.limits, /self-assessments/i);
  assert.match(a.limits, /won't suggest/i);
});
