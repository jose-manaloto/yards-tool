# yards-tool

Calibration tool case study. Next.js 16 + Prisma 7 + Neon Postgres, deployed on Vercel.

## The model

Six tables. Org structure is a single self-referential `Team` table with a `kind`
(`COMPANY` / `DEPARTMENT` / `TEAM`), so the roll-up and suppression rules are
implemented once and behave identically at every level.

Ratings are append-only. A change inserts a new row pointing at its predecessor
via `modifiesRatingId` and flips the predecessor's `isActive` to `false`. A
revert is just another change. The history is the chain.

A self-rating is one where the proposer is the subject — `isSelf` is a generated
column, so it cannot disagree with the data it is derived from.

## What the database guarantees

These hold even if application code is wrong:

| Guarantee | Mechanism |
| --- | --- |
| One self-rating per person per cycle | partial unique index on `(cycleId, personId) WHERE isSelf` |
| One active manager rating per person per cycle | partial unique index on `(cycleId, personId) WHERE NOT isSelf AND isActive` |
| Every change carries a written reason | check constraint, `trim()`ed so whitespace fails |
| A rating cannot supersede itself | check constraint |
| A team cannot be its own parent | check constraint |

The second one is what stops a person being counted twice in a roll-up.

## What the code guarantees

- **Self-ratings never enter a distribution.** Applied in `lib/calibration.ts`,
  the only read path, so no caller can skip it.
- **Small groups are suppressed.** Under five people, hidden. And if suppressing
  leaves exactly one visible sibling, that sibling is hidden too — otherwise its
  numbers plus the parent total give the hidden group away by subtraction.
- **The rules are pure functions.** `lib/rules.ts` has no database access, so
  every rule is tested directly.

## Connections

App queries use the pooled `DATABASE_URL` (the `-pooler` host) through
`@prisma/adapter-pg`, with `attachDatabasePool` so Vercel Fluid compute drains
the pool cleanly.

Migrations use the direct `DATABASE_URL_UNPOOLED`. PgBouncer runs in transaction
mode, so session state is not preserved between statements — Prisma's migration
advisory lock would be unreliable through the pooler.

## Running it

```bash
neon deploy            # pulls DATABASE_URL + DATABASE_URL_UNPOOLED into .env.local
npm run db:migrate:deploy
npm run db:seed:local
npm run dev
```

## Tests

```bash
npm test        # rules engine, no database needed
npm run test:db # proves the database rejects bad writes
npm run test:all
```

## Seeded scenario

Matches the brief:

| Team | People | Exceeding+ | Status |
| --- | --- | --- | --- |
| Product | 8 | 50% | Flagged (guide is 40%) |
| Platform | 7 | 29% | Within guide |
| Design | 6 | 33% | Within guide |
| Research | 3 | — | Hidden, under 5 |

The department rolls up to 38% — within guide even though a child team is
flagged. One Product rating has been through a calibration session
(Strong → Exceeding, with a written reason) so the history view has real data.

All people and ratings are invented.
