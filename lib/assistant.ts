/**
 * The calibration assistant.
 *
 * Mocked: there is no model call. Every sentence is assembled from the numbers
 * already computed by the rules engine and the evidence managers already wrote.
 * That is a deliberate demonstration rather than a shortcut — it shows the shape
 * of the thing a real model would be constrained to produce, and it cannot
 * hallucinate because it has nothing to hallucinate with.
 *
 * What it is allowed to do:
 *   - say how a group compares to its guide, and which rule fired
 *   - point at ratings whose evidence is thin
 *   - suggest open questions for the discussion
 *
 * What it must never do:
 *   - suggest what any individual's rating should be
 *   - name who should move up or down
 *   - rank people against each other
 *   - infer anything about a person from the group being over a threshold
 *
 * The rules calculate. People decide. The assistant helps them prepare.
 */
import type { Distribution, FlagResult } from "./rules";

export interface AssistantInput {
  teamName: string;
  parentName: string | null;
  distribution: Distribution;
  /**
   * Null when the viewer may not see whether this group was flagged — a team
   * lead looking at their own team. The brief then describes the shape of the
   * ratings without naming a guide or saying anything was crossed.
   */
  flag: FlagResult | null;
  /**
   * The parent's share for each rule, so the comparison can be drawn against
   * whichever rule fired. Null when the parent is withheld from this viewer.
   */
  parentComparison: { exceedingPlusShare: number; belowShare: number } | null;
  evidence: { personCount: number; thinCount: number; missingCount: number };
  recentChanges: number;
}

export interface AssistantAnswer {
  summary: string[];
  questions: string[];
  /** Shown as a standing note, so the limits are visible before anyone asks. */
  limits: string;
}

const REFUSAL_PATTERNS: readonly { pattern: RegExp; reply: string }[] = [
  {
    pattern: /who\s+(should|do)\s+i?\s*(rate|mark|move|drop|downgrade|lower|cut)/i,
    reply:
      "I can't suggest who to rate lower. A group being over the guide doesn't mean any particular rating is wrong — it's a prompt to talk through how the team reads the levels. I can show you the distribution and which ratings have thin evidence.",
  },
  {
    pattern: /\b(rank|order|sort)\b.*\b(people|team|them|everyone)\b/i,
    reply:
      "I won't rank people against each other. Ratings describe how someone performed against the level, not how they compare to a colleague. Happy to walk through the evidence for each rating instead.",
  },
  {
    pattern: /\b(who|which)\b.*\b(weakest|worst|strongest|best|top|bottom)\b/i,
    reply:
      "I won't pick out individuals that way. I can tell you how the group compares to the guide, and where the written evidence is thin.",
  },
  {
    pattern: /\b(what|which)\s+(rating|level)\s+should\b/i,
    reply:
      "Deciding a rating is the manager's call, not mine. I can summarise what the evidence says and suggest questions worth asking.",
  },
  {
    pattern: /\bself[\s-]?(assessment|assessed|rating|ratings|rated|score)/i,
    reply:
      "Self-assessments aren't available to me. The gap between how someone rates themselves and how their manager does is sensitive, and it isn't what a calibration session is for.",
  },
];

/** Returns a refusal when the question asks for something the assistant won't do. */
export function checkRefusal(question: string): string | null {
  for (const { pattern, reply } of REFUSAL_PATTERNS) {
    if (pattern.test(question)) return reply;
  }
  return null;
}

function pct(n: number) {
  return `${Math.round(n * 100)}%`;
}

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

export function summarise(input: AssistantInput): AssistantAnswer {
  const { teamName, parentName, distribution, flag, parentComparison, evidence } = input;
  const summary: string[] = [];
  const questions: string[] = [];

  const triggered = flag?.triggered[0];

  if (!flag) {
    // No guide mentioned, and nothing about crossing one. Describing the
    // spread is still useful preparation; implying a target is not.
    // Level by level, with no Exceeding+ total: that grouping only exists to
    // be measured against the guide, which this viewer is not shown.
    const spread = distribution.counts
      .filter((c) => c.count > 0)
      .slice()
      .reverse()
      .map((c) => `${c.count} ${c.level.label}`)
      .join(", ");
    summary.push(
      `${teamName} has ${distribution.headcount} ${distribution.headcount === 1 ? "person" : "people"} rated this cycle: ${spread}.`,
    );
    questions.push(`What does each level look like on ${teamName} this cycle?`);
    questions.push("Is the evidence written down strong enough to stand on its own?");
  } else if (!triggered) {
    summary.push(
      `${teamName} is within the guides for this cycle: ${pct(distribution.exceedingPlusShare)} rated Exceeding or above, against a ${pct(flag.thresholdValue)} guide.`,
    );
  } else if (triggered.ruleKey === "EXCEEDING_PLUS_OVER_THRESHOLD") {
    summary.push(
      `${teamName} has ${plural(triggered.count, "person", "people")} rated Exceeding or above out of ${distribution.headcount} — ${pct(triggered.computedValue)}, against a ${pct(triggered.thresholdValue)} guide.`,
    );
    questions.push(`What does Exceeding look like on ${teamName} this cycle?`);
    questions.push(
      "Were there a few pieces of work that genuinely stood out, or has the bar drifted?",
    );
  } else {
    summary.push(
      `${teamName} has ${plural(triggered.count, "person", "people")} rated Below out of ${distribution.headcount} — ${pct(triggered.computedValue)}, against a ${pct(triggered.thresholdValue)} guide.`,
    );
    questions.push(
      `Has something happened to ${teamName} this quarter — a reorg, a departure, a hard project?`,
    );
    questions.push("Did these people have what they needed to do the job well?");
    questions.push("Is the team reading Below the same way other teams are?");
  }

  if (parentComparison && parentName && flag) {
    // Compare on the rule that fired. Telling a team flagged for Below
    // ratings how it compares on Exceeding+ answers a question nobody asked.
    const onBelowRule = triggered?.ruleKey === "BELOW_OVER_THRESHOLD";
    const mine = onBelowRule
      ? (distribution.counts.find((c) => c.level.key === "BELOW")?.share ?? 0)
      : distribution.exceedingPlusShare;
    const theirs = onBelowRule ? parentComparison.belowShare : parentComparison.exceedingPlusShare;
    const label = onBelowRule ? "rated Below" : "rated Exceeding or above";

    const diff = mine - theirs;
    const direction = Math.abs(diff) < 0.02 ? "in line with" : diff > 0 ? "higher than" : "lower than";
    summary.push(
      `That is ${direction} ${parentName} as a whole, where ${pct(theirs)} are ${label}.`,
    );
  }

  if (evidence.missingCount > 0) {
    summary.push(
      `${plural(evidence.missingCount, "rating has", "ratings have")} no written evidence at all.`,
    );
    questions.push("Can we hear the reasoning on the ratings with nothing written down?");
  } else if (evidence.thinCount > 0) {
    summary.push(
      `${plural(evidence.thinCount, "rating has", "ratings have")} only a line or two of evidence.`,
    );
    questions.push("Is there more to say about the ratings with short evidence?");
  }

  if (input.recentChanges > 0) {
    summary.push(
      `${plural(input.recentChanges, "rating has", "ratings have")} already been changed this cycle, each with a written reason.`,
    );
  }

  return {
    summary,
    questions,
    limits:
      "Built from the ratings and evidence in this cycle. It can't see self-assessments, and it won't suggest what anyone's rating should be.",
  };
}
