-- CreateTable
CREATE TABLE "lead_enrichment_jobs" (
    "id" SERIAL NOT NULL,
    "leadId" INTEGER NOT NULL,
    "orgId" INTEGER NOT NULL,
    "userId" INTEGER,
    "bullmqJobId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "result" JSONB,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "lead_enrichment_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "lead_enrichment_jobs_bullmqJobId_key" ON "lead_enrichment_jobs"("bullmqJobId");

-- CreateIndex
CREATE INDEX "lead_enrichment_jobs_orgId_status_idx" ON "lead_enrichment_jobs"("orgId", "status");

-- CreateIndex
CREATE INDEX "lead_enrichment_jobs_leadId_createdAt_idx" ON "lead_enrichment_jobs"("leadId", "createdAt");

-- CreateIndex
CREATE INDEX "lead_enrichment_jobs_userId_idx" ON "lead_enrichment_jobs"("userId");

-- AddForeignKey
ALTER TABLE "lead_enrichment_jobs" ADD CONSTRAINT "lead_enrichment_jobs_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_enrichment_jobs" ADD CONSTRAINT "lead_enrichment_jobs_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_enrichment_jobs" ADD CONSTRAINT "lead_enrichment_jobs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
