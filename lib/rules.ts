/**
 * Calibration rules. Pure functions over plain data — no database, no I/O —
 * so every rule can be tested directly and behaves identically at team,
 * department and company level.
 *
 * The rules calculate. People decide.
 */

export const EXCEEDING_PLUS_THRESHOLD = 0.4;
export const BELOW_THRESHOLD = 0.6;
export const MIN_GROUP_SIZE = 5;

export type LevelKey = "BELOW" | "DEVELOPING" | "STRONG" | "EXCEEDING" | "EXCEPTIONAL";

export interface Level {
  key: LevelKey;
  label: string;
  ordinal: number;
  isExceedingOrAbove: boolean;
}

export const LEVELS: readonly Level[] = [
  { key: "BELOW", label: "Below", ordinal: 1, isExceedingOrAbove: false },
  { key: "DEVELOPING", label: "Developing", ordinal: 2, isExceedingOrAbove: false },
  { key: "STRONG", label: "Strong", ordinal: 3, isExceedingOrAbove: false },
  { key: "EXCEEDING", label: "Exceeding", ordinal: 4, isExceedingOrAbove: true },
  { key: "EXCEPTIONAL", label: "Exceptional", ordinal: 5, isExceedingOrAbove: true },
] as const;

/** A rating as the rules engine sees it. Self-ratings are excluded upstream. */
export interface CountedRating {
  personId: string;
  levelKey: LevelKey;
}

export interface OrgNode {
  id: string;
  name: string;
  kind: "COMPANY" | "DEPARTMENT" | "TEAM";
  parentId: string | null;
}

export interface LevelCount {
  level: Level;
  count: number;
  share: number;
}

export interface Distribution {
  nodeId: string;
  headcount: number;
  counts: LevelCount[];
  exceedingPlusCount: number;
  exceedingPlusShare: number;
}

export type RuleKey = "EXCEEDING_PLUS_OVER_THRESHOLD" | "BELOW_OVER_THRESHOLD";

export interface FlagResult {
  nodeId: string;
  flagged: boolean;
  /** The rule that fired, or the Exceeding+ rule when nothing did. */
  ruleKey: RuleKey;
  computedValue: number;
  thresholdValue: number;
  headcount: number;
  /** Every rule that fired. More than one can apply to the same group. */
  triggered: TriggeredRule[];
}

export interface TriggeredRule {
  ruleKey: RuleKey;
  /** Plain English, for a leader rather than an engineer. */
  label: string;
  computedValue: number;
  thresholdValue: number;
  /** How many people the rule counted. */
  count: number;
}

/**
 * The rules are a list, not a pair of hardcoded branches: a threshold that
 * moves, or a sixth rule, is a change to this array rather than to the engine.
 *
 * Both current rules say the same thing in opposite directions — a group whose
 * ratings cluster hard at one end is worth a conversation. Neither says any
 * individual rating is wrong.
 */
export interface FlagRule {
  key: RuleKey;
  label: string;
  threshold: number;
  /** Levels this rule counts. */
  counts: (level: Level) => boolean;
}

export const FLAG_RULES: readonly FlagRule[] = [
  {
    key: "EXCEEDING_PLUS_OVER_THRESHOLD",
    label: "Exceeding or above",
    threshold: EXCEEDING_PLUS_THRESHOLD,
    counts: (l) => l.isExceedingOrAbove,
  },
  {
    key: "BELOW_OVER_THRESHOLD",
    label: "Below",
    threshold: BELOW_THRESHOLD,
    counts: (l) => l.key === "BELOW",
  },
] as const;

/**
 * Suppressed groups expose no numbers at all. `reason` explains which rule hid
 * them so the UI can say why rather than silently rendering nothing.
 */
export type SuppressionReason =
  /** Fewer than minGroupSize people. */
  | "BELOW_MIN_SIZE"
  /** Hidden so a suppressed sibling cannot be derived by subtraction. */
  | "SIBLING_RESIDUAL"
  /** Hidden so the suppressed groups beneath it cannot be derived. */
  | "CHILD_RESIDUAL";

export interface VisibleDistribution {
  suppressed: false;
  distribution: Distribution;
}

export interface SuppressedDistribution {
  suppressed: true;
  nodeId: string;
  reason: SuppressionReason;
  minGroupSize: number;
}

export type MaybeSuppressed = VisibleDistribution | SuppressedDistribution;

const levelByKey = new Map(LEVELS.map((l) => [l.key, l]));

export function getLevel(key: LevelKey): Level {
  const level = levelByKey.get(key);
  if (!level) throw new Error(`Unknown rating level: ${key}`);
  return level;
}

/**
 * Count ratings by level. Returns every level, including zeroes, so a chart
 * never silently drops an empty band.
 */
export function computeDistribution(nodeId: string, ratings: readonly CountedRating[]): Distribution {
  const headcount = ratings.length;
  const tally = new Map<LevelKey, number>(LEVELS.map((l) => [l.key, 0]));

  for (const r of ratings) {
    getLevel(r.levelKey); // throws on an unknown level rather than miscounting
    tally.set(r.levelKey, (tally.get(r.levelKey) ?? 0) + 1);
  }

  const counts: LevelCount[] = LEVELS.map((level) => {
    const count = tally.get(level.key) ?? 0;
    return { level, count, share: headcount === 0 ? 0 : count / headcount };
  });

  const exceedingPlusCount = counts
    .filter((c) => c.level.isExceedingOrAbove)
    .reduce((sum, c) => sum + c.count, 0);

  return {
    nodeId,
    headcount,
    counts,
    exceedingPlusCount,
    exceedingPlusShare: headcount === 0 ? 0 : exceedingPlusCount / headcount,
  };
}

/**
 * Evaluate every rule against a group. A group can trigger more than one, and
 * the result carries all of them so the UI can say which fired rather than
 * just that something did.
 */
export function evaluateFlag(
  distribution: Distribution,
  rules: readonly FlagRule[] = FLAG_RULES,
): FlagResult {
  const triggered: TriggeredRule[] = [];

  if (distribution.headcount > 0) {
    for (const rule of rules) {
      const count = distribution.counts
        .filter((c) => rule.counts(c.level))
        .reduce((sum, c) => sum + c.count, 0);
      const share = count / distribution.headcount;
      // Strictly greater: a group sitting exactly on the guide is within it.
      if (share > rule.threshold) {
        triggered.push({
          ruleKey: rule.key,
          label: rule.label,
          computedValue: share,
          thresholdValue: rule.threshold,
          count,
        });
      }
    }
  }

  const first = triggered[0];
  return {
    nodeId: distribution.nodeId,
    flagged: triggered.length > 0,
    ruleKey: first?.ruleKey ?? "EXCEEDING_PLUS_OVER_THRESHOLD",
    computedValue: first?.computedValue ?? distribution.exceedingPlusShare,
    thresholdValue: first?.thresholdValue ?? EXCEEDING_PLUS_THRESHOLD,
    headcount: distribution.headcount,
    triggered,
  };
}

/** Every descendant of a node, excluding the node itself. */
export function descendantsOf(nodeId: string, nodes: readonly OrgNode[]): OrgNode[] {
  const childrenByParent = new Map<string, OrgNode[]>();
  for (const n of nodes) {
    if (n.parentId === null) continue;
    const list = childrenByParent.get(n.parentId) ?? [];
    list.push(n);
    childrenByParent.set(n.parentId, list);
  }

  const out: OrgNode[] = [];
  const seen = new Set<string>([nodeId]);
  const queue = [...(childrenByParent.get(nodeId) ?? [])];

  while (queue.length > 0) {
    const next = queue.shift()!;
    if (seen.has(next.id)) continue; // defensive: a cycle must not hang the walk
    seen.add(next.id);
    out.push(next);
    queue.push(...(childrenByParent.get(next.id) ?? []));
  }

  return out;
}

/**
 * Roll a node up over itself plus all descendants. One implementation, so a
 * department total can never disagree with the teams beneath it.
 */
export function rollUp(
  nodeId: string,
  nodes: readonly OrgNode[],
  ratingsByNode: ReadonlyMap<string, readonly CountedRating[]>,
): Distribution {
  const scope = [nodeId, ...descendantsOf(nodeId, nodes).map((n) => n.id)];
  const combined: CountedRating[] = [];
  for (const id of scope) combined.push(...(ratingsByNode.get(id) ?? []));
  return computeDistribution(nodeId, combined);
}

/**
 * Small-group suppression.
 *
 * Hiding a group under five is not enough on its own: if a parent total is
 * visible and every sibling but one is visible, the hidden group is recoverable
 * by subtraction. So when suppressing leaves exactly one visible sibling, the
 * next-smallest sibling is suppressed too.
 */
export function applySuppression(
  siblings: readonly Distribution[],
  minGroupSize: number = MIN_GROUP_SIZE,
): MaybeSuppressed[] {
  const suppressed = new Map<string, SuppressionReason>();

  for (const d of siblings) {
    if (d.headcount < minGroupSize) suppressed.set(d.nodeId, "BELOW_MIN_SIZE");
  }

  // If exactly one sibling remains visible, it can be derived from the parent
  // total minus the others, so suppress the next smallest as well.
  if (suppressed.size > 0) {
    let remaining = siblings.filter((d) => !suppressed.has(d.nodeId));
    while (remaining.length === 1 && siblings.length > 1) {
      suppressed.set(remaining[0].nodeId, "SIBLING_RESIDUAL");
      remaining = siblings.filter((d) => !suppressed.has(d.nodeId));
    }
  }

  return siblings.map((d) => {
    const reason = suppressed.get(d.nodeId);
    return reason
      ? { suppressed: true as const, nodeId: d.nodeId, reason, minGroupSize }
      : { suppressed: false as const, distribution: d };
  });
}

/**
 * Whether a parent may publish its own roll-up.
 *
 * Suppressing a child is not enough on its own. If the parent's total is
 * visible, a reader can subtract the parent's direct members and every visible
 * child, and whatever remains belongs to the hidden children. With one hidden
 * child that residual *is* its headcount, exactly. With a handful it is a
 * narrow range.
 *
 * So the parent total is withheld unless the residual is spread over enough
 * hidden groups to be uninformative, or is large enough that knowing it tells
 * you nothing about any individual.
 */
export function canPublishParentTotal({
  parentHeadcount,
  ownHeadcount,
  childDistributions,
  suppressedChildIds,
  minGroupSize = MIN_GROUP_SIZE,
}: {
  /** Roll-up over the parent and all descendants. */
  parentHeadcount: number;
  /** People reporting directly to the parent, excluding children. */
  ownHeadcount: number;
  childDistributions: readonly Distribution[];
  suppressedChildIds: ReadonlySet<string>;
  minGroupSize?: number;
}): boolean {
  const hidden = childDistributions.filter((d) => suppressedChildIds.has(d.nodeId));
  if (hidden.length === 0) return true;

  const visibleTotal = childDistributions
    .filter((d) => !suppressedChildIds.has(d.nodeId))
    .reduce((sum, d) => sum + d.headcount, 0);

  // What a reader can attribute to the hidden groups by subtraction.
  const residual = parentHeadcount - ownHeadcount - visibleTotal;

  // A residual of at least minGroupSize is itself a group large enough that it
  // would not be suppressed on its own, so publishing it identifies nobody.
  // Below that, the residual is small enough to pin down the hidden groups
  // however many of them there are: with one it is exact, and with two the
  // only splits available are a handful of near-identical pairs.
  return residual >= minGroupSize;
}
