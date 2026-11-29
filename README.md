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
explicit role is `PEOPLE_ADMIN` (People Ecosystem).

| Action | Who |
| --- | --- |
| See a person's rating and evidence | the person, anyone in their reporting line, anyone leading their team or a team above it, People Ecosystem |
| Change a person's rating | the same, except never yourself — not even as People Ecosystem |
| See a team's aggregate | whoever leads that team or a team above it, People Ecosystem |
| See whether a team is **flagged** | whoever leads the team *above* it, People Ecosystem — not the team's own lead |

Membership is deliberately not enough to see your own team's aggregate. A
distribution over a small group is close to individual data, and allowing it
would let anyone walk upward to the department roll-up.

For the same reason the department total is withheld from a team lead: they see
their own team's numbers, but not a roll-up covering people outside their line,
because the teams they cannot see would be recoverable by subtraction.

A team lead also does not see whether their own team is flagged. A flag is the
agenda for a department-level conversation, and telling the lead first invites
adjusting ratings before that conversation happens. They still see every
number and can draw their own conclusions; what they do not get is the tool
pointing at the threshold. Over MCP the field is **omitted** rather than
returned as `false` — a false negative is worse than a gap, because an agent
would repeat it confidently.

## MCP

`POST /api/mcp` exposes read-only tools to an agent: `list_scope`,
`get_department_view`, `get_team_ratings`, `get_rating_history`, and
`decline_rating_recommendation`, plus `list_people` and `sign_in_as`.

`list_scope` exists because an agent that has to guess a group name cannot
tell a typo from a refusal — both come back as "no access". It returns the
cycles and the groups this viewer may open, with their ids, and leaks nothing:
a group appears only if the viewer could already open it.

The agent is just another caller. Every tool goes through the same
`lib/calibration.ts` choke point as the web UI, so it sees exactly what the
person it acts for would see — enforced by the code path, not by prompt text.

Auth is a bearer token (`MCP_TOKEN`) plus an `x-act-as` header carrying a signed
viewer token. There is no ambient access: the agent always acts as a named
person.

An agent arriving without a viewer token can obtain one: `list_people` shows
who it may act as and what each can see, and `sign_in_as` returns a token for
one of them. The **server** mints it — the agent has no access to the signing
secret and cannot construct one. That is the property real OAuth gives you,
with the consent step stubbed out for the demo.

Choosing an identity grants nothing. Whoever is picked, the agent gets exactly
that person's access; the permissions layer does not know the caller is a
model. Until it signs in, every data tool refuses.

Withheld from the agent by construction:

- **self-assessments** — the gap between how someone rates themselves and how
  their manager does is the most inferentially dangerous data here, and nothing
  in a calibration session needs it
- **judgement** — the agent cannot suggest a level, rank people, or say who
  should move.

One tool writes. `change_rating` records a change the person has already
decided: their level, their reason, in their words. It is two-step — preview,
then confirm with a signed token that commits to exactly what was shown, so a
token issued for one reason cannot apply a different one. The preview is
permissioned like a read, so someone who cannot write never sees whose rating
they were aiming at.

It does not reimplement anything: it calls the same `changeRating` the web UI
uses, so permissions, the written-reason constraint and the append-only chain
are identical. The change is attributed to the person, not to the agent.

An agent acting for a leader will eventually be asked who to rate lower. Server
instructions alone are weak against that, so there are three layers: the
instructions say it, every tool response repeats the boundary beside its data,
and `decline_rating_recommendation` makes refusing something the agent *does* —
with our wording, and visible in the transcript so it can be audited.

The layer that matters most is structural: the tools return nothing that could
support a recommendation. No rankings, no self-assessments, no suppressed
groups, no writes.

### Public demo endpoint

`POST /api/mcp/demo` takes no headers at all — some connectors (Grok's among
them) accept a URL and nothing else.

The agent connects, calls `sign_in_as`, and the **server** holds the identity
against the transport's session id, stored in the database because serverless
gives a fresh process per request. The agent never carries a token.

This removes the outer gate, not the rules inside it. An agent here still acts
as a named person: sign in as Ana and you get Ana's access, which is almost
nothing. Two connections do not share an identity, and every data tool refuses
until one is chosen. `/api/mcp` keeps its bearer token.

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

## Deployment

Pushes to `main` deploy to production automatically. Migrations run before the
build (`vercel-build`), and functions run in `syd1` so they sit beside the
database rather than crossing the Pacific on every query.

## Continuous integration

Every push and pull request runs the full suite against a Postgres service
container, not Neon: the constraint tests write rows, and a shared database
would make them order-dependent and leave debris behind on failure.

Build runs before typecheck, because it generates the Prisma client and Next's
route types — neither is committed, and tsc needs both.

## Tests

Access rules are enforced in `lib/calibration.ts`, which both the web pages
and the MCP server go through — nothing is hidden only in a component.
`tests/parity.integration.test.ts` checks that by reading the bytes each path
actually sends: the server-rendered payload, not the painted page. A rule
enforced client-side would fail there.

```bash
npm test         # rules engine + permissions, no database needed
npm run test:db  # proves the database rejects bad writes
npm run test:mcp # agent sees exactly what its viewer may see (needs the app running)
npm run test:all
```

## Flag rules

Flagging is a list of rules, not a pair of hardcoded branches, so a moved
threshold or a third rule is a change to an array:

| Rule | Fires when |
| --- | --- |
| `EXCEEDING_PLUS_OVER_THRESHOLD` | more than 40% rated Exceeding or above |
| `BELOW_OVER_THRESHOLD` | more than 60% rated Below |

Only the lowest level counts toward the second — a team of new starters rated
Developing is not the same as a team rated Below. Both say the same thing in
opposite directions: a group whose ratings cluster hard at one end is worth a
conversation. Neither says any individual rating is wrong.

## The assistant

Mocked, with no model call. Every sentence is assembled from the distribution
the rules engine already computed and the evidence managers already wrote, so
it cannot invent anything. It goes through the same entitlement checks as every
other read, refuses groups under five, and withholds the parent comparison when
the parent itself is withheld.

Questions asking who to rate lower, who is weakest, how to rank people, or
anything about self-assessments are refused with an explanation and an offer of
what it can show instead.

## Seeded scenario

The first four teams match the brief. Growth is added to demonstrate the
second rule.

| Team | People | Status |
| --- | --- | --- |
| Product | 8 | Flagged — 50% Exceeding+, guide is 40% |
| Platform | 7 | Within guide — 29% |
| Design | 6 | Within guide — 33% |
| Growth | 6 | Flagged — 67% Below, guide is 60% |
| Research | 3 | Hidden, under 5 |

One Product rating has been through a calibration session (Strong → Exceeding,
with a written reason) so the history view has real data.

All people and ratings are invented.
