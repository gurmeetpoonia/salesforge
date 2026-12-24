ALTER TABLE "notifications" ADD COLUMN "orgId" INTEGER, ADD COLUMN "eventKey" TEXT;
CREATE UNIQUE INDEX "notifications_eventKey_key" ON "notifications" ("eventKey");
CREATE INDEX "notifications_userId_orgId_createdAt_idx" ON "notifications" ("userId", "orgId", "createdAt");
