// Find Leads "discover" slots: a user may start discovery once per slot.
// Slots start every 3 hours: 12am, 3am, 6am, 9am, 12pm, 3pm, 6pm and 9pm.
// Times use FIND_LEADS_TZ (default Asia/Kolkata).
const SLOT_START_HOURS = [0, 3, 6, 9, 12, 15, 18, 21];
const TZ = process.env.FIND_LEADS_TZ || "Asia/Kolkata";

const localParts = (ms) => {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(ms));
  const get = (t) => Number(parts.find((x) => x.type === t).value);
  return { year: get("year"), month: get("month"), day: get("day"),
           hour: get("hour"), minute: get("minute"), second: get("second") };
};

// Returns { slotStartMs, nextSlotMs, tz } for the slot that contains nowMs.
const getSlot = (nowMs = Date.now()) => {
  const q = localParts(nowMs);
  const offsetMs = Date.UTC(q.year, q.month - 1, q.day, q.hour, q.minute, q.second) - Math.floor(nowMs / 1000) * 1000;
  const startHour = [...SLOT_START_HOURS].reverse().find((h) => h <= q.hour);
  const nextHour = SLOT_START_HOURS.find((h) => h > q.hour);
  const slotStartMs = Date.UTC(q.year, q.month - 1, q.day, startHour) - offsetMs;
  const nextSlotMs = nextHour === undefined
    ? Date.UTC(q.year, q.month - 1, q.day + 1, 0) - offsetMs
    : Date.UTC(q.year, q.month - 1, q.day, nextHour) - offsetMs;
  return { slotStartMs, nextSlotMs, tz: TZ };
};

module.exports = { getSlot };
