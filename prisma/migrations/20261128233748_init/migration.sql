-- CreateEnum
CREATE TYPE "TeamKind" AS ENUM ('COMPANY', 'DEPARTMENT', 'TEAM');

-- CreateEnum
CREATE TYPE "PersonStatus" AS ENUM ('ACTIVE', 'ON_LEAVE', 'DEPARTED');

-- CreateEnum
CREATE TYPE "CycleStatus" AS ENUM ('DRAFT', 'PROPOSING', 'CALIBRATING', 'CLOSED');

-- CreateTable
CREATE TABLE "Team" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "TeamKind" NOT NULL,
    "parentTeamId" TEXT,
    "leaderId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Team_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Person" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT,
    "preferredName" TEXT,
    "email" TEXT NOT NULL,
    "managerId" TEXT,
    "teamId" TEXT NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "status" "PersonStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Person_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CalibrationCycle" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "CycleStatus" NOT NULL DEFAULT 'DRAFT',
    "opensAt" TIMESTAMP(3) NOT NULL,
    "closesAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CalibrationCycle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RatingLevel" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "isExceedingOrAbove" BOOLEAN NOT NULL,

    CONSTRAINT "RatingLevel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Rating" (
    "id" TEXT NOT NULL,
    "cycleId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "teamIdAtRating" TEXT NOT NULL,
    "levelId" TEXT NOT NULL,
    "evidence" TEXT,
    "modifiesRatingId" TEXT,
    "reason" TEXT,
    "proposedByPersonId" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "isSelf" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "Rating_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CalibrationFlag" (
    "id" TEXT NOT NULL,
    "cycleId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "ruleKey" TEXT NOT NULL,
    "computedValue" DOUBLE PRECISION NOT NULL,
    "thresholdValue" DOUBLE PRECISION NOT NULL,
    "headcount" INTEGER NOT NULL,
    "triggeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "CalibrationFlag_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Team_parentTeamId_idx" ON "Team"("parentTeamId");

-- CreateIndex
CREATE INDEX "Team_kind_idx" ON "Team"("kind");

-- CreateIndex
CREATE UNIQUE INDEX "Person_employeeId_key" ON "Person"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "Person_email_key" ON "Person"("email");

-- CreateIndex
CREATE INDEX "Person_teamId_idx" ON "Person"("teamId");

-- CreateIndex
CREATE INDEX "Person_managerId_idx" ON "Person"("managerId");

-- CreateIndex
CREATE UNIQUE INDEX "CalibrationCycle_name_key" ON "CalibrationCycle"("name");

-- CreateIndex
CREATE UNIQUE INDEX "RatingLevel_key_key" ON "RatingLevel"("key");

-- CreateIndex
CREATE UNIQUE INDEX "RatingLevel_ordinal_key" ON "RatingLevel"("ordinal");

-- CreateIndex
CREATE INDEX "Rating_cycleId_personId_idx" ON "Rating"("cycleId", "personId");

-- CreateIndex
CREATE INDEX "Rating_cycleId_teamIdAtRating_idx" ON "Rating"("cycleId", "teamIdAtRating");

-- CreateIndex
CREATE INDEX "Rating_modifiesRatingId_idx" ON "Rating"("modifiesRatingId");

-- CreateIndex
CREATE INDEX "CalibrationFlag_cycleId_idx" ON "CalibrationFlag"("cycleId");

-- CreateIndex
CREATE UNIQUE INDEX "CalibrationFlag_cycleId_teamId_ruleKey_key" ON "CalibrationFlag"("cycleId", "teamId", "ruleKey");

-- AddForeignKey
ALTER TABLE "Team" ADD CONSTRAINT "Team_parentTeamId_fkey" FOREIGN KEY ("parentTeamId") REFERENCES "Team"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Team" ADD CONSTRAINT "Team_leaderId_fkey" FOREIGN KEY ("leaderId") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Person" ADD CONSTRAINT "Person_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Person" ADD CONSTRAINT "Person_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Rating" ADD CONSTRAINT "Rating_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "CalibrationCycle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Rating" ADD CONSTRAINT "Rating_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Rating" ADD CONSTRAINT "Rating_teamIdAtRating_fkey" FOREIGN KEY ("teamIdAtRating") REFERENCES "Team"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Rating" ADD CONSTRAINT "Rating_levelId_fkey" FOREIGN KEY ("levelId") REFERENCES "RatingLevel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Rating" ADD CONSTRAINT "Rating_proposedByPersonId_fkey" FOREIGN KEY ("proposedByPersonId") REFERENCES "Person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Rating" ADD CONSTRAINT "Rating_modifiesRatingId_fkey" FOREIGN KEY ("modifiesRatingId") REFERENCES "Rating"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalibrationFlag" ADD CONSTRAINT "CalibrationFlag_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "CalibrationCycle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalibrationFlag" ADD CONSTRAINT "CalibrationFlag_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Constraints Prisma cannot express. These are the guarantees that must hold
-- even if application code is wrong, so they live in the database.
-- ---------------------------------------------------------------------------

-- isSelf is derived, never written by hand: a self-rating is one where the
-- proposer is the subject. Generated means the two can never disagree.
ALTER TABLE "Rating" DROP COLUMN "isSelf";
ALTER TABLE "Rating" ADD COLUMN "isSelf" BOOLEAN
  GENERATED ALWAYS AS ("proposedByPersonId" = "personId") STORED;

-- An employee self-rates at most once per cycle.
CREATE UNIQUE INDEX "Rating_one_self_per_cycle"
  ON "Rating" ("cycleId", "personId")
  WHERE "isSelf";

-- Exactly one active manager rating per person per cycle. This is what stops
-- a person being counted twice in a roll-up.
CREATE UNIQUE INDEX "Rating_one_active_manager_per_cycle"
  ON "Rating" ("cycleId", "personId")
  WHERE NOT "isSelf" AND "isActive";

-- Every rating that supersedes another must carry a non-empty written reason.
-- trim() so whitespace does not satisfy the audit trail.
ALTER TABLE "Rating" ADD CONSTRAINT "Rating_change_needs_reason"
  CHECK ("modifiesRatingId" IS NULL OR ("reason" IS NOT NULL AND length(trim("reason")) > 0));

-- A rating may not supersede itself.
ALTER TABLE "Rating" ADD CONSTRAINT "Rating_no_self_reference"
  CHECK ("modifiesRatingId" IS NULL OR "modifiesRatingId" <> "id");

-- A team cannot be its own parent.
ALTER TABLE "Team" ADD CONSTRAINT "Team_no_self_parent"
  CHECK ("parentTeamId" IS NULL OR "parentTeamId" <> "id");
