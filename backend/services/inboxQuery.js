// Inbox SQL helpers: numbers for the page header that are cheaper to compute in Postgres than in Node
// (bound parameters only, no string concatenation of user input). `db` is anything with
// $queryRawUnsafe (Prisma client, or a test adapter). The controller ignores a failure here.

const SENT_CTE = (withCampaign) => `
  sent AS (
    SELECT id, "messageId", recipient, subject, "createdAt", metadata
    FROM email_events
    WHERE "orgId" = $1 AND type::text = 'SENT'
      AND metadata->>'campaignId' ~ '^[0-9]+$'
      AND (metadata->>'campaignId')::int > 0
      ${withCampaign ? `AND (metadata->>'campaignId')::int = $2` : ""}
  ),
  flags AS (
    SELECT "messageId",
           bool_or(type::text = 'REPLIED') AS replied,
           bool_or(type::text = 'BOUNCED') AS bounced,
           max(CASE WHEN type::text = 'REPLIED' AND (metadata->>'readAt') IS NULL THEN 1 ELSE 0 END) AS unread,
           max(CASE WHEN type::text = 'REPLIED' THEN "createdAt" END) AS last_reply
    FROM email_events
    WHERE "orgId" = $1 AND "messageId" IS NOT NULL AND type::text IN ('REPLIED', 'BOUNCED')
    GROUP BY "messageId"
  ),
  joined AS (
    SELECT s.*, COALESCE(f.replied, false) AS replied,
           (COALESCE(f.bounced, false) AND NOT COALESCE(f.replied, false)) AS bounced,
           COALESCE(f.unread, 0) AS unread, f.last_reply
    FROM sent s LEFT JOIN flags f ON f."messageId" = s."messageId"
  )`;

const params = (orgId, campaignId, extra = []) => (campaignId ? [orgId, campaignId, ...extra] : [orgId, ...extra]);
const num = (v) => Number(v) || 0;

// Sent vs replied per day for the last `days` days (zero-filled), plus median hours to first reply.
const insights = async (db, orgId, { campaignId = null, days = 14 } = {}) => {
  const d = Math.min(90, Math.max(1, days));
  const base = params(orgId, campaignId);
  const daily = await db.$queryRawUnsafe(
    `WITH ${SENT_CTE(Boolean(campaignId))},
     series AS (SELECT generate_series(current_date - (${d} - 1), current_date, interval '1 day')::date AS day)
     SELECT to_char(series.day, 'YYYY-MM-DD') AS day,
            (SELECT count(*) FROM joined j WHERE j."createdAt"::date = series.day) AS sent,
            (SELECT count(*) FROM joined j WHERE j.last_reply IS NOT NULL AND j.last_reply::date = series.day) AS replied
     FROM series ORDER BY series.day`,
    ...base
  );
  const med = await db.$queryRawUnsafe(
    `WITH ${SENT_CTE(Boolean(campaignId))},
     first_reply AS (
       SELECT j.id, min(e."createdAt") AS at, j."createdAt" AS sent_at
       FROM joined j JOIN email_events e
         ON e."messageId" = j."messageId" AND e."orgId" = $1 AND e.type::text = 'REPLIED'
       GROUP BY j.id, j."createdAt"
     )
     SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (at - sent_at)) / 3600.0) AS hours, count(*) AS n
     FROM first_reply WHERE at >= sent_at`,
    ...base
  );
  const hours = med[0] && med[0].hours != null ? Math.round(Number(med[0].hours) * 10) / 10 : null;
  return {
    trend: daily.map((r) => ({ day: r.day, sent: num(r.sent), replied: num(r.replied) })),
    medianReplyHours: hours,
  };
};

module.exports = { insights };
