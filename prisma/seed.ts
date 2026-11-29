/**
 * Seeds the scenario from the brief with entirely made-up people:
 *
 *   Product department
 *     Product team    8 people   50% Exceeding+   FLAGGED (guide is 40%)
 *     Platform team   7 people   29%
 *     Design team     6 people   33%
 *     Growth team     6 people   67% Below        FLAGGED (guide is 60%)
 *     Research team   3 people   suppressed (under 5)
 *
 * Growth is not in the brief. It demonstrates the second rule, which catches
 * a group clustered at the bottom the way the first catches one clustered at
 * the top.
 *
 * Also seeds a self-rating for some people and a superseded manager rating,
 * so the exclusion and history rules are exercised by real rows.
 */
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";

const connectionString = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL not set");

const prisma = new PrismaClient({ adapter: new PrismaPg(new Pool({ connectionString })) });

const LEVELS = [
  { key: "BELOW", label: "Below", ordinal: 1, isExceedingOrAbove: false },
  { key: "DEVELOPING", label: "Developing", ordinal: 2, isExceedingOrAbove: false },
  { key: "STRONG", label: "Strong", ordinal: 3, isExceedingOrAbove: false },
  { key: "EXCEEDING", label: "Exceeding", ordinal: 4, isExceedingOrAbove: true },
  { key: "EXCEPTIONAL", label: "Exceptional", ordinal: 5, isExceedingOrAbove: true },
];

type TeamSpec = {
  key: string;
  name: string;
  leadFirst: string;
  leadLast: string;
  /** Level keys for the members, in order. */
  members: string[];
  /**
   * Squads beneath this team. Exercises a fourth org level, so the roll-up and
   * suppression rules are proven to work at a depth nobody hardcoded.
   */
  subTeams?: TeamSpec[];
};

const TEAMS: TeamSpec[] = [
  {
    key: "product",
    name: "Product",
    leadFirst: "Mara",
    leadLast: "Whitcombe",
    // Seeded as 1 Exceptional + 2 Exceeding + 5 Strong. The calibration session
    // below promotes one Strong to Exceeding, landing on the brief's scenario:
    // 1 Exceptional + 3 Exceeding of 8 = 50% Exceeding+, over the 40% guide.
    members: [
      "EXCEPTIONAL",
      "EXCEEDING",
      "EXCEEDING",
      "STRONG",
      "STRONG",
      "STRONG",
      "STRONG",
      "STRONG",
    ],
  },
  {
    key: "platform",
    name: "Platform",
    leadFirst: "Tomas",
    leadLast: "Ngata",
    // 2 of 7 = 29%
    members: ["EXCEEDING", "EXCEEDING", "STRONG", "STRONG", "STRONG", "DEVELOPING", "DEVELOPING"],
  },
  {
    key: "design",
    name: "Design",
    leadFirst: "Priya",
    leadLast: "Raman",
    // 2 of 6 = 33%
    members: ["EXCEPTIONAL", "EXCEEDING", "STRONG", "STRONG", "STRONG", "DEVELOPING"],
  },
  {
    key: "growth",
    name: "Growth",
    leadFirst: "Arlo",
    leadLast: "Venn",
    // 4 of 6 = 67% rated Below, over the 60% guide -> flagged at the low end.
    // A team that has had a hard quarter, or a manager rating harshly: the
    // rule does not say which, only that it is worth a conversation.
    members: ["BELOW", "BELOW", "BELOW", "BELOW", "DEVELOPING", "STRONG"],
  },
  {
    key: "research",
    name: "Research",
    leadFirst: "Joon",
    leadLast: "Park",
    // under 5 -> suppressed
    members: ["EXCEEDING", "STRONG", "STRONG"],
  },
];

const FIRST_NAMES = [
  "Ana", "Beau", "Cleo", "Dev", "Esi", "Finn", "Gita", "Hugo",
  "Iris", "Jae", "Kahu", "Lena", "Moss", "Nina", "Omar", "Pita",
  "Quinn", "Rafa", "Sione", "Tess", "Uma", "Vik", "Wren", "Xan",
  "Yuki", "Zane", "Aroha", "Bodhi", "Cass", "Dane", "Elli", "Fox",
];
const LAST_NAMES = [
  "Alder", "Brook", "Castro", "Deane", "Ellery", "Faber", "Grange", "Hollis",
  "Ingram", "Jarvis", "Keeler", "Lowry", "Marsh", "Nolan", "Okafor", "Pryce",
  "Quill", "Rhodes", "Sayer", "Thorne", "Udall", "Vance", "Welsh", "Xiao",
  "Yates", "Zelen", "Ashby", "Benson", "Calder", "Drury", "Eames", "Frost",
];

async function main() {
  // Idempotent: clear in FK-safe order so the seed can be re-run.
  await prisma.calibrationFlag.deleteMany();
  await prisma.rating.deleteMany();
  await prisma.person.updateMany({ data: { managerId: null } });
  await prisma.team.updateMany({ data: { leaderId: null } });
  await prisma.person.deleteMany();
  await prisma.team.deleteMany();
  await prisma.calibrationCycle.deleteMany();
  await prisma.ratingLevel.deleteMany();

  const levels = new Map<string, string>();
  for (const l of LEVELS) {
    const created = await prisma.ratingLevel.create({ data: l });
    levels.set(l.key, created.id);
  }

  const company = await prisma.team.create({
    data: { name: "Company", kind: "COMPANY" },
  });
  const department = await prisma.team.create({
    data: { name: "Product department", kind: "DEPARTMENT", parentTeamId: company.id },
  });

  const cycle = await prisma.calibrationCycle.create({
    data: {
      name: "Q4 FY26",
      status: "CALIBRATING",
      opensAt: new Date("2026-10-01T00:00:00Z"),
      closesAt: new Date("2026-12-15T00:00:00Z"),
    },
  });

  // A department leader who sits above the team leads and runs the session.
  const deptLead = await prisma.person.create({
    data: {
      employeeId: "E0001",
      firstName: "Belle",
      lastName: "Harrow",
      email: "belle.harrow@example.test",
      teamId: department.id,
      startDate: new Date("2023-02-01T00:00:00Z"),
    },
  });
  await prisma.team.update({
    where: { id: department.id },
    data: { leaderId: deptLead.id },
  });

  // An HR partner who sits at company level and leads nobody. Their access
  // comes entirely from the PEOPLE_ADMIN grant, not from the org tree — which is
  // the whole point of keeping that one role explicit.
  await prisma.person.create({
    data: {
      employeeId: "E0002",
      firstName: "Nadia",
      lastName: "Okonjo",
      email: "nadia.okonjo@example.test",
      teamId: company.id,
      startDate: new Date("2022-07-11T00:00:00Z"),
    },
  });

  let employeeSeq = 3; // E0001 is the department lead, E0002 the HR partner
  let nameSeq = 0;
  const nextEmployeeId = () => `E${String(employeeSeq++).padStart(4, "0")}`;

  // Recursive, so the seed can describe an org of any depth without the loop
  // caring how deep it goes — the same property the rules engine relies on.
  async function createTeamTree(spec: TeamSpec, parentTeamId: string, managerId: string) {
    const team = await prisma.team.create({
      data: { name: spec.name, kind: "TEAM", parentTeamId },
    });

    const lead = await prisma.person.create({
      data: {
        employeeId: nextEmployeeId(),
        firstName: spec.leadFirst,
        lastName: spec.leadLast,
        email: `${spec.leadFirst.toLowerCase()}.${spec.leadLast.toLowerCase()}@example.test`,
        teamId: team.id,
        managerId,
        startDate: new Date("2024-03-01T00:00:00Z"),
      },
    });
    await prisma.team.update({ where: { id: team.id }, data: { leaderId: lead.id } });

    for (const [index, levelKey] of spec.members.entries()) {
      const firstName = FIRST_NAMES[nameSeq % FIRST_NAMES.length];
      const lastName = LAST_NAMES[nameSeq % LAST_NAMES.length];
      nameSeq++;

      const person = await prisma.person.create({
        data: {
          employeeId: nextEmployeeId(),
          firstName,
          lastName,
          email: `${firstName.toLowerCase()}.${lastName.toLowerCase()}${nameSeq}@example.test`,
          teamId: team.id,
          managerId: lead.id,
          startDate: new Date("2025-01-20T00:00:00Z"),
        },
      });

      // Every third person self-rates, one level above where their manager
      // landed where possible — context for the conversation, never counted.
      if (index % 3 === 0) {
        const selfLevel =
          levelKey === "EXCEPTIONAL" ? "EXCEPTIONAL" : levelKey === "STRONG" ? "EXCEEDING" : levelKey;
        await prisma.rating.create({
          data: {
            cycleId: cycle.id,
            personId: person.id,
            teamIdAtRating: team.id,
            levelId: levels.get(selfLevel)!,
            proposedByPersonId: person.id, // self-rating: proposer is the subject
            evidence: "Self-assessment submitted at the start of the cycle.",
          },
        });
      }

      await prisma.rating.create({
        data: {
          cycleId: cycle.id,
          personId: person.id,
          teamIdAtRating: team.id,
          levelId: levels.get(levelKey)!,
          proposedByPersonId: lead.id,
          evidence: `Shipped against their goals this quarter; see ${firstName}'s check-in notes.`,
        },
      });
    }

    for (const child of spec.subTeams ?? []) {
      await createTeamTree(child, team.id, lead.id);
    }
  }

  for (const spec of TEAMS) {
    await createTeamTree(spec, department.id, deptLead.id);
  }

  // One rating that has been through the session: Product, Strong -> Exceeding,
  // with a written reason, so the history view has something real to show.
  const productTeam = await prisma.team.findFirstOrThrow({ where: { name: "Product" } });
  const strongId = levels.get("STRONG")!;
  const original = await prisma.rating.findFirstOrThrow({
    where: {
      cycleId: cycle.id,
      teamIdAtRating: productTeam.id,
      levelId: strongId,
      isActive: true,
      isSelf: false,
    },
  });

  await prisma.$transaction([
    prisma.rating.update({ where: { id: original.id }, data: { isActive: false } }),
    prisma.rating.create({
      data: {
        cycleId: cycle.id,
        personId: original.personId,
        teamIdAtRating: original.teamIdAtRating,
        levelId: levels.get("EXCEEDING")!,
        proposedByPersonId: deptLead.id,
        modifiesRatingId: original.id,
        reason:
          "Led the migration end to end and picked up the on-call rotation when the team was short. Scope matches others rated Exceeding in the department.",
        evidence: original.evidence,
      },
    }),
  ]);

  const counts = {
    teams: await prisma.team.count(),
    people: await prisma.person.count(),
    ratings: await prisma.rating.count(),
    selfRatings: await prisma.rating.count({ where: { isSelf: true } }),
    activeManagerRatings: await prisma.rating.count({ where: { isSelf: false, isActive: true } }),
  };
  console.log("Seeded:", counts);
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (err) => {
    console.error(err);
    await prisma.$disconnect();
    process.exit(1);
  });
