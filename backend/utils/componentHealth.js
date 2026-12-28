// Cache only probe results. No tenant data, connection strings or provider errors.
function cachedProbe(check, lifetime, timeout = 2000) {
  let entry;
  return function read() {
    if (entry && Date.now() < entry.expires) return entry.value;
    let timer;
    const work = Promise.resolve().then(check);
    const deadline = new Promise(resolve => {
      timer = setTimeout(() => resolve({ status: "Timed out" }), timeout);
    });
    const value = Promise.race([work, deadline])
      .catch(() => ({ status: "Unavailable" }))
      .finally(() => clearTimeout(timer));
    entry = { expires: Date.now() + lifetime, value };
    return value;
  };
}

async function workerStatus(source, connection) {
  if (connection?.status !== "ready") return { status: "Queue disconnected" };
  const items = [source, ...Object.values(source || {})].filter(Boolean);
  const workers = items.filter(item => typeof item.isRunning === "function");
  if (workers.length) {
    const active = workers.some(worker => worker.isRunning() && !worker.closing &&
      !(typeof worker.isPaused === "function" && worker.isPaused()));
    return { status: active ? "Running" : "Paused or stopped" };
  }
  const queue = items.find(item => typeof item.getWorkers === "function");
  if (!queue) return { status: "Unknown" };
  const attached = await queue.getWorkers();
  if (!Array.isArray(attached)) return { status: "Unknown" };
  return { status: attached.length ? "Connected" : "None detected" };
}

function createHealth({ prisma, redisClient, bullmqConnection, queueSource, verifyEmail }) {
  const database = cachedProbe(async () => {
    const start = Date.now();
    await prisma.$queryRaw`SELECT 1`;
    const latencyMs = Date.now() - start;
    return { status: latencyMs < 500 ? "Operational" : "Slow", latencyMs };
  }, 5000);
  const redis = cachedProbe(async () => {
    const ok = redisClient.isReady && await redisClient.ping() === "PONG";
    return { status: ok ? "Operational" : "Unavailable" };
  }, 5000);
  const workers = cachedProbe(() => workerStatus(queueSource(), bullmqConnection), 10000);
  const email = cachedProbe(async () => {
    const ok = await verifyEmail();
    return { status: ok === null ? "Not configured" : ok ? "Verified" : "Unavailable" };
  }, 300000, 6000);
  return async function read(platform) {
    const [db, cache, jobs, smtp] = await Promise.all([database(), redis(), workers(), email()]);
    return {
      database: platform ? db : { status: db.status },
      redis: cache, workers: jobs, email: smtp,
    };
  };
}

module.exports = { createHealth, workerStatus, cachedProbe };
