// Inbox SQL helpers. The old controller pulled every REPLIED / BOUNCED messageId into Node and sent
// them back as `IN (...)` / `NOT IN (...)` lists, which gets slower with every email. These queries
// let Postgres do the filtering, counting and paging with bound parameters (no string concatenation
// of user input). `db` is anything with $queryRawUnsafe (Prisma client, or a test adapter).
// The controller falls back to the old Prisma path if any of this throws.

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

// Returns { ids, total } for one page of the list.
const listIds = async (db, orgId, { status = "all", campaignId = null, emails = [], q = "", unread = false, sort = "newest", limit = 25, offset = 0 } = {}) => {
  const base = params(orgId, campaignId);
  const p = [...base];
  const next = (v) => (p.push(v), `$${p.length}`);
  const where = [];
  if (status === "replied") where.push("replied");
  if (status === "bounced") where.push("bounced");
  if (status === "waiting") where.push("NOT replied AND NOT bounced");
  if (unread) where.push("unread = 1");
  if (q) {
    const like = next(`%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    const emailList = emails.length ? ` OR lower(recipient) = ANY(${next(emails.map((e) => String(e).toLowerCase()))}::text[])` : "";
    where.push(`(recipient ILIKE ${like} OR COALESCE(subject, '') ILIKE ${like}${emailList})`);
  }
  const order =
    sort === "oldest" ? `"createdAt" ASC, id ASC` : sort === "replies" ? `last_reply DESC NULLS LAST, "createdAt" DESC, id DESC` : `"createdAt" DESC, id DESC`;
  const lim = next(limit);
  const off = next(offset);
  const rows = await db.$queryRawUnsafe(
    `WITH ${SENT_CTE(Boolean(campaignId))}
     SELECT id, count(*) OVER () AS total FROM joined
     ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY ${order} LIMIT ${lim}::int OFFSET ${off}::int`,
    ...p
  );
  if (!rows.length) {
    // An offset past the end returns no rows, so count separately to keep `total` right.
    const cp = p.slice(0, p.length - 2);
    const c = await db.$queryRawUnsafe(
      `WITH ${SENT_CTE(Boolean(campaignId))} SELECT count(*) AS total FROM joined ${where.length ? `WHERE ${where.join(" AND ")}` : ""}`,
      ...cp
    );
    return { ids: [], total: num(c[0] && c[0].total) };
  }
  return { ids: rows.map((r) => num(r.id)), total: num(rows[0].total) };
};

const summary = async (db, orgId, { campaignId = null } = {}) => {
  const rows = await db.$queryRawUnsafe(
    `WITH ${SENT_CTE(Boolean(campaignId))}
     SELECT count(*) AS sent,
            count(*) FILTER (WHERE replied) AS replied,
            count(*) FILTER (WHERE bounced) AS bounced,
            count(*) FILTER (WHERE unread = 1) AS unread
     FROM joined`,
    ...params(orgId, campaignId)
  );
  const r = rows[0] || {};
  const sent = num(r.sent);
  const replied = num(r.replied);
  const bounced = num(r.bounced);
  return {
    sent,
    replied,
    bounced,
    waiting: Math.max(0, sent - replied - bounced),
    unread: num(r.unread),
    replyRate: sent ? Math.round((replied / sent) * 1000) / 10 : 0,
  };
};

// Campaign "labels" with how many emails each has (for the sidebar).
const campaignCounts = async (db, orgId) => {
  const rows = await db.$queryRawUnsafe(
    `WITH ${SENT_CTE(false)}
     SELECT (metadata->>'campaignId')::int AS id, count(*) AS count,
            count(*) FILTER (WHERE replied) AS replied,
            count(*) FILTER (WHERE unread = 1) AS unread
     FROM joined GROUP BY 1 ORDER BY count(*) DESC LIMIT 50`,
    orgId
  );
  return rows.map((r) => ({ id: num(r.id), count: num(r.count), replied: num(r.replied), unread: num(r.unread) }));
};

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

// Marks every reply of one sent email as read (stores metadata.readAt). Returns rows changed.
const markRead = async (db, orgId, messageId, at = new Date().toISOString()) => {
  if (!messageId) return 0;
  const rows = await db.$queryRawUnsafe(
    `UPDATE email_events
        SET metadata = (CASE WHEN jsonb_typeof(metadata) = 'object' THEN metadata ELSE '{}'::jsonb END) || jsonb_build_object('readAt', $3::text)
      WHERE "orgId" = $1 AND "messageId" = $2 AND type::text = 'REPLIED' AND (metadata->>'readAt') IS NULL
      RETURNING id`,
    orgId,
    messageId,
    at
  );
  return rows.length;
};

module.exports = { listIds, summary, campaignCounts, insights, markRead };
