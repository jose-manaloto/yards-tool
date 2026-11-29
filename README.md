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

## Auth and permissions

**Authentication is throwaway.** `/sign-in` is a person picker with no password.
The cookie is HMAC-signed so it cannot be edited client-side, which is enough to
demo the permissions layer honestly. `lib/session.ts` is the only module that
would be replaced by a real identity provider; nothing downstream depends on how
the viewer was identified.

**Authorisation is real**, and derived from the org tree rather than a role
column, so a reorg updates permissions without a data migration. The only
explicit role is `HR_ADMIN`.

| Action | Who |
| --- | --- |
| See a person's rating and evidence | the person, anyone in their reporting line, anyone leading their team or a team above it, HR admin |
| Change a person's rating | the same, except never yourself — not even as HR admin |
| See a team's aggregate | whoever leads that team or a team above it, HR admin |

Membership is deliberately not enough to see your own team's aggregate. A
distribution over a small group is close to individual data, and allowing it
would let anyone walk upward to the department roll-up.

For the same reason the department total is withheld from a team lead: they see
their own team's numbers, but not a roll-up covering people outside their line,
because the teams they cannot see would be recoverable by subtraction.

## MCP

`POST /api/mcp` exposes three read-only tools to an agent:
`get_department_view`, `get_team_ratings`, `get_rating_history`.

The agent is just another caller. Every tool goes through the same
`lib/calibration.ts` choke point as the web UI, so it sees exactly what the
person it acts for would see — enforced by the code path, not by prompt text.

Auth is a bearer token (`MCP_TOKEN`) plus an `x-act-as` header carrying a signed
viewer token. There is no ambient access: the agent always acts as a named
person.

Withheld from the agent by construction:

- **self-assessments** — the gap between how someone rates themselves and how
  their manager does is the most inferentially dangerous data here, and nothing
  in a calibration session needs it
- **writes** — every tool is `readOnlyHint`. The agent cannot propose or change
  a rating.

Mint a token for testing:

```bash
npx dotenv -e .env.local -- npx tsx scripts/act-as.ts "Belle" MEMBER
```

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

## Continuous integration

Every push and pull request runs the full suite against a Postgres service
container, not Neon: the constraint tests write rows, and a shared database
would make them order-dependent and leave debris behind on failure.

Build runs before typecheck, because it generates the Prisma client and Next's
route types — neither is committed, and tsc needs both.

## Tests

```bash
npm test         # rules engine + permissions, no database needed
npm run test:db  # proves the database rejects bad writes
npm run test:mcp # agent sees exactly what its viewer may see (needs the app running)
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
