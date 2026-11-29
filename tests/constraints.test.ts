/**
 * Proves the database rejects writes that would miscount a rating, even if
 * application code is wrong. Requires DATABASE_URL_UNPOOLED; run with:
 *   npx dotenv -e .env.local -- npx tsx --test tests/constraints.test.ts
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";

const connectionString = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
const pool = new Pool({ connectionString });

let cycleId: string;
let teamId: string;
let personId: string;
let managerId: string;
let strongId: string;
let exceedingId: string;

before(async () => {
  const q = async (sql: string) => (await pool.query(sql)).rows;
  [{ id: cycleId }] = await q(`select id from "CalibrationCycle" limit 1`);
  [{ id: teamId }] = await q(`select id from "Team" where kind='TEAM' limit 1`);
  [{ id: strongId }] = await q(`select id from "RatingLevel" where key='STRONG'`);
  [{ id: exceedingId }] = await q(`select id from "RatingLevel" where key='EXCEEDING'`);

  // A fresh person with no ratings, so these tests do not collide with seed data.
  const [p] = await q(`
    insert into "Person" ("id","employeeId","firstName","email","teamId","startDate","updatedAt")
    values (gen_random_uuid()::text, 'TEST-' || substr(gen_random_uuid()::text,1,8),
            'Test', 'test-' || substr(gen_random_uuid()::text,1,8) || '@example.test',
            '${teamId}', now(), now())
    returning id`);
  personId = p.id;
  [{ id: managerId }] = await q(`select id from "Person" where id <> '${personId}' limit 1`);
});

after(async () => {
  await pool.query(`delete from "Rating" where "personId" = $1`, [personId]);
  await pool.query(`delete from "Person" where id = $1`, [personId]);
  await pool.end();
});

function insertRating(opts: {
  levelId: string;
  proposedBy: string;
  modifies?: string | null;
  reason?: string | null;
}) {
  return pool.query(
    `insert into "Rating"
       ("id","cycleId","personId","teamIdAtRating","levelId","proposedByPersonId","modifiesRatingId","reason")
     values (gen_random_uuid()::text,$1,$2,$3,$4,$5,$6,$7) returning id, "isSelf"`,
    [cycleId, personId, teamId, opts.levelId, opts.proposedBy, opts.modifies ?? null, opts.reason ?? null],
  );
}

test("isSelf is derived from proposer = subject, not supplied", async () => {
  const self = await insertRating({ levelId: strongId, proposedBy: personId });
  assert.equal(self.rows[0].isSelf, true);

  const mgr = await insertRating({ levelId: strongId, proposedBy: managerId });
  assert.equal(mgr.rows[0].isSelf, false);
});

test("a second self-rating in the same cycle is rejected", async () => {
  await assert.rejects(
    () => insertRating({ levelId: exceedingId, proposedBy: personId }),
    /Rating_one_self_per_cycle/,
  );
});

test("a second active manager rating in the same cycle is rejected", async () => {
  await assert.rejects(
    () => insertRating({ levelId: exceedingId, proposedBy: managerId }),
    /Rating_one_active_manager_per_cycle/,
  );
});

test("a change without a reason is rejected", async () => {
  const { rows } = await pool.query(
    `select id from "Rating" where "personId"=$1 and not "isSelf" and "isActive"`,
    [personId],
  );
  await assert.rejects(
    () => insertRating({ levelId: exceedingId, proposedBy: managerId, modifies: rows[0].id }),
    /Rating_change_needs_reason/,
  );
});

test("a whitespace-only reason is rejected", async () => {
  const { rows } = await pool.query(
    `select id from "Rating" where "personId"=$1 and not "isSelf" and "isActive"`,
    [personId],
  );
  await assert.rejects(
    () =>
      insertRating({
        levelId: exceedingId,
        proposedBy: managerId,
        modifies: rows[0].id,
        reason: "   ",
      }),
    /Rating_change_needs_reason/,
  );
});

test("superseding in one transaction succeeds and leaves exactly one active rating", async () => {
  const { rows: current } = await pool.query(
    `select id from "Rating" where "personId"=$1 and not "isSelf" and "isActive"`,
    [personId],
  );
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(`update "Rating" set "isActive"=false where id=$1`, [current[0].id]);
    await client.query(
      `insert into "Rating"
         ("id","cycleId","personId","teamIdAtRating","levelId","proposedByPersonId","modifiesRatingId","reason")
       values (gen_random_uuid()::text,$1,$2,$3,$4,$5,$6,$7)`,
      [cycleId, personId, teamId, exceedingId, managerId, current[0].id, "Scope matches others at this level."],
    );
    await client.query("commit");
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    client.release();
  }

  const { rows: active } = await pool.query(
    `select count(*)::int c from "Rating" where "personId"=$1 and not "isSelf" and "isActive"`,
    [personId],
  );
  assert.equal(active[0].c, 1);
});

test("the chain replays to the active rating", async () => {
  // The invariant behind "nobody's rating is ever miscounted": walking the
  // chain from its head must land on exactly the row marked active.
  const { rows } = await pool.query(
    `select id, "modifiesRatingId", "isActive", "levelId"
     from "Rating" where "personId" = $1 and not "isSelf"`,
    [personId],
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const supersededBy = new Map(
    rows.filter((r) => r.modifiesRatingId).map((r) => [r.modifiesRatingId, r.id]),
  );

  const heads = rows.filter((r) => !r.modifiesRatingId);
  assert.equal(heads.length, 1, "exactly one chain head");

  let cursor = heads[0].id;
  const seen = new Set([cursor]);
  while (supersededBy.has(cursor)) {
    cursor = supersededBy.get(cursor)!;
    assert.equal(seen.has(cursor), false, "chain must not loop");
    seen.add(cursor);
  }

  assert.equal(seen.size, rows.length, "every row is on the chain");
  assert.equal(byId.get(cursor)!.isActive, true, "the chain tail is the active rating");
});

test("a rating cannot supersede itself", async () => {
  await assert.rejects(
    () =>
      pool.query(
        `update "Rating" set "modifiesRatingId" = id, reason='x'
         where "personId"=$1 and "isActive" and not "isSelf"`,
        [personId],
      ),
    /Rating_no_self_reference/,
  );
});
