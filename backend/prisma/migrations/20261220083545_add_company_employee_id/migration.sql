ALTER TABLE "org_memberships"
ADD COLUMN IF NOT EXISTS "employeeId" TEXT;

ALTER TABLE "team_invites"
ADD COLUMN IF NOT EXISTS "employeeId" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "org_memberships_orgId_employeeId_key"
ON "org_memberships"("orgId", "employeeId");
