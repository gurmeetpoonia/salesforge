const test = require("node:test");
const assert = require("node:assert");
const { mock } = require("node:test");

const { prisma } = require("../config/postgres");
const auditService = require("../services/auditService");
const usageService = require("../services/usageService");
const webhookService = require("../services/webhookService");
const leadActivityService = require("../services/leadActivityService");

mock.method(auditService, "recordAudit", async () => {});
mock.method(usageService, "incrementUsage", async () => {});
mock.method(webhookService, "publish", async () => {});
mock.method(leadActivityService, "recordActivity", async () => {});

// Mock Prisma models used by the tests.
prisma.lead = {
  findFirst: mock.fn(async () => null),
  findUnique: mock.fn(async () => null),
  findMany: mock.fn(async () => []),
  update: mock.fn(async () => ({})),
  count: mock.fn(async () => 0),
};

prisma.emailEvent = {
  findMany: mock.fn(async () => []),
  findFirst: mock.fn(async () => null),
};

prisma.auditLog = {
  count: mock.fn(async () => 0),
};

// Mock the background queue before importing the controller.
// This prevents the test from starting a real BullMQ Worker or Redis connection.
const queuePath = require.resolve("../queues/leadEnrichmentQueue");

require.cache[queuePath] = {
  id: queuePath,
  filename: queuePath,
  loaded: true,
  exports: {
    enqueueLeadEnrichmentJob: mock.fn(async (jobId) => ({
      id: `lead-enrichment-${jobId}`,
    })),
    recoverPendingEnrichmentJobs: mock.fn(async () => 0),
  },
};

// Mock the persistent enrichment job model.
prisma.leadEnrichmentJob = {
  create: mock.fn(async ({ data }) => ({
    id: 123,
    ...data,
  })),
  update: mock.fn(async () => ({})),
  updateMany: mock.fn(async () => ({ count: 0 })),
  findFirst: mock.fn(async () => null),
  findMany: mock.fn(async () => []),
};
// Mock serialized Prisma transactions for daily-limit tests.
let transactionTail = Promise.resolve();
let nextTestJobId = 123;
const persistedTestJobs = [];

prisma.$transaction = mock.fn(async (callback) => {
  let release;

  const previous = transactionTail;

  transactionTail = new Promise((resolve) => {
    release = resolve;
  });

  await previous;

  try {
    return await callback({
      $queryRaw: mock.fn(async () => []),

      leadEnrichmentJob: {
        count: mock.fn(async ({ where }) => {
          return persistedTestJobs.filter((job) => {
            if (job.orgId !== where.orgId) return false;

            if (where.status.in) {
              return where.status.in.includes(job.status);
            }

            if (where.status === "COMPLETED") {
              return (
                job.status === "COMPLETED" &&
                job.completedAt >= where.completedAt.gte
              );
            }

            return false;
          }).length;
        }),

        create: mock.fn(async ({ data }) => {
          const job = {
            id: nextTestJobId++,
            ...data,
          };

          persistedTestJobs.push(job);

          return job;
        }),
      },

      auditLog: {
        count: mock.fn(async () => 0),
      },
    });
  } finally {
    release();
  }
});

const leadEnrichmentService = require("../services/leadEnrichmentService");
const leadController = require("../controllers/leadController");
const { AppError } = require("../middleware/errorHandler");

// Mock Express response.
const mockRes = () => {
  let resolve;

  const promise = new Promise((r) => {
    resolve = r;
  });

  const res = {
    statusCode: 200,
    jsonData: null,
    promise,
  };

  res.status = function (code) {
    this.statusCode = code;
    return this;
  };

  res.json = function (data) {
    this.jsonData = data;
    resolve(this);
    return this;
  };

  return res;
};

// Mock Express next().
const mockNext = () => {
  let resolve;

  const promise = new Promise((r) => {
    resolve = r;
  });

  const next = mock.fn((err) => {
    resolve(err);
  });

  next.promise = promise;

  return next;
};

// Service unit tests.
test("Lead Enrichment Unit Tests", async (t) => {
  await t.test(
    "verifyDomainAndEmail - identifies free email providers without errors",
    async () => {
      const res = await leadEnrichmentService.verifyDomainAndEmail(
        "gmail.com",
        "test@gmail.com"
      );

      assert.strictEqual(res.isFreeEmail, true);
      assert.strictEqual(res.domain, "gmail.com");
    }
  );

  await t.test(
    "enrichLeadRecord - extracts domain from email and avoids inventing false facts",
    async () => {
      const mockLead = {
        id: 101,
        email: "contact@salesforge.ai",
        name: "Jordan Lee",
        domain: null,
        companyName: null,
        jobTitle: null,
        location: null,
      };

      const result = await leadEnrichmentService.enrichLeadRecord(mockLead);

      assert.ok(result.enrichmentPayload, "Enrichment payload must exist");
      assert.strictEqual(result.enrichmentPayload.leadId, 101);
      assert.ok(result.enrichmentPayload.sources, "Must report data sources status");
      assert.ok(
        result.enrichmentPayload.verification,
        "Must include verification details"
      );

      // Without external API keys, providers should not invent information.
      if (!leadEnrichmentService.API_KEYS.clearbit) {
        assert.strictEqual(
          result.enrichmentPayload.sources.clearbit.configured,
          false
        );

        assert.strictEqual(
          result.enrichmentPayload.sources.clearbit.status,
          "unconfigured"
        );
      }

      if (!leadEnrichmentService.API_KEYS.hunter) {
        assert.strictEqual(
          result.enrichmentPayload.sources.hunter.configured,
          false
        );
      }
    }
  );

  await t.test(
    "enrichLeadRecord - throws error when lead has no email",
    async () => {
      await assert.rejects(
        async () => {
          await leadEnrichmentService.enrichLeadRecord({});
        },
        {
          message: "Lead with a valid email is required for enrichment.",
        }
      );
    }
  );
});

// Controller and tenant isolation tests.
test("Lead Enrichment Controller & Tenant Isolation", async (t) => {
  await t.test(
    "enrichLead - throws 404 AppError if lead not found or belongs to another org",
    async () => {
      prisma.lead.findFirst.mock.mockImplementationOnce(async () => null);

      const req = {
        params: { id: "999" },
        orgId: 1,
        user: { id: 10, name: "Test User" },
      };

      const res = mockRes();
      const next = mockNext();

      leadController.enrichLead(req, res, next);

      const err = await next.promise;

      assert.ok(err instanceof AppError);
      assert.strictEqual(err.statusCode, 404);
      assert.strictEqual(err.message, "Lead not found.");
    }
  );

  await t.test(
    "enrichLead - creates a background job and returns 202",
    async () => {
      const existingLead = {
        id: 42,
        orgId: 5,
        name: "Jane Doe",
        email: "jane@acmecorp.org",
        domain: null,
        companyName: null,
        jobTitle: null,
      };

      prisma.lead.findFirst.mock.mockImplementationOnce(
        async ({ where }) => {
          assert.strictEqual(where.id, 42);
          assert.strictEqual(where.orgId, 5);
          return existingLead;
        }
      );

      const req = {
        params: { id: "42" },
        orgId: 5,
        user: { id: 10, name: "Alex Admin" },
      };

      const res = mockRes();
      const next = mockNext();

      leadController.enrichLead(req, res, next);

      await Promise.race([res.promise, next.promise]);

      const responseData = res.jsonData;

      assert.ok(responseData, "Response data must be sent");
      assert.strictEqual(res.statusCode, 202);
      assert.strictEqual(responseData.success, true);
      assert.strictEqual(responseData.data.jobId, 123);
      assert.strictEqual(responseData.data.leadId, 42);
      assert.strictEqual(responseData.data.status, "QUEUED");
      assert.strictEqual(responseData.data.progress, 0);
    }
  );
    await t.test(
      "enrichLead - parallel requests cannot exceed the daily limit",
    async () => {
      const previousLimit = process.env.ENRICH_DAILY_LIMIT;
      process.env.ENRICH_DAILY_LIMIT = "2";

      try {
        prisma.lead.findFirst.mock.mockImplementation(
          async ({ where }) => ({
            id: where.id,
            orgId: where.orgId,
            name: "Parallel Test Lead",
            email: "test@example.com",
          })
        );

        const sendRequest = async (leadId) => {
          const req = {
            params: { id: String(leadId) },
            orgId: 77,
            user: { id: 10, name: "Test User" },
          };

          const res = mockRes();
          const next = mockNext();

          leadController.enrichLead(req, res, next);

          const outcome = await Promise.race([
            res.promise.then(() => ({
              status: res.statusCode,
              response: res.jsonData,
            })),
            next.promise.then((error) => ({
              status: error.statusCode,
              error,
            })),
          ]);

          return outcome;
        };

        const results = await Promise.all([
          sendRequest(101),
          sendRequest(102),
          sendRequest(103),
        ]);

        const successful = results.filter(
          (result) => result.status === 202
        );

        const rejected = results.filter(
          (result) => result.status === 429
        );

        assert.strictEqual(
          successful.length,
          2,
          "Exactly two requests should be accepted"
        );

        assert.strictEqual(
          rejected.length,
          1,
          "The third request should be rejected"
        );
      } finally {
        if (previousLimit === undefined) {
          delete process.env.ENRICH_DAILY_LIMIT;
        } else {
          process.env.ENRICH_DAILY_LIMIT = previousLimit;
        }
      }
    }
  );
  await t.test(
    "getLeadById - includes enrichment object in response",
    async () => {
      const enrichedLead = {
        id: 55,
        orgId: 3,
        name: "Sam Smith",
        email: "sam@example.com",
        scoreDetails: {
          enrichment: {
            status: "completed",
            verification: {
              emailDeliverability: "deliverable",
            },
          },
        },
        engagement: {},
      };

      prisma.lead.findFirst.mock.mockImplementationOnce(
        async () => enrichedLead
      );

      prisma.emailEvent.findMany.mock.mockImplementationOnce(
        async () => []
      );

      const req = {
        params: { id: "55" },
        orgId: 3,
        user: { id: 1, name: "Reader" },
      };

      const res = mockRes();
      const next = mockNext();

      leadController.getLeadById(req, res, next);

      await Promise.race([res.promise, next.promise]);

      const responseData = res.jsonData;

      assert.ok(responseData.success);
      assert.ok(responseData.data.enrichment);

      assert.strictEqual(
        responseData.data.enrichment.status,
        "completed"
      );

      assert.strictEqual(
        responseData.data.enrichment.verification.emailDeliverability,
        "deliverable"
      );
    }
  );
});