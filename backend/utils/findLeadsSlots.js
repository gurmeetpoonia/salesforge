// Find Leads "discover" slots: a user may start discovery once per 3-hour slot.
// Slots start at 12am, 3am, 6am, 9am, 12pm, 3pm, 6pm and 9pm in FIND_LEADS_TZ (default Asia/Kolkata).
const SLOT_START_HOURS = [0, 3, 6, 9, 12, 15, 18, 21];
const DAY_MS = 24 * 60 * 60 * 1000;

const getDefaultTz = () => process.env.FIND_LEADS_TZ || "Asia/Kolkata";

const localParts = (ms, tz) => {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(ms));
  const get = (t) => Number(parts.find((x) => x.type === t).value);
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
    second: get("second"),
  };
};

// Returns { slotStartMs, nextSlotMs, slotOfDay, slotIndex, tz } for the slot containing nowMs.
const getSlot = (nowMs = Date.now(), tz = getDefaultTz()) => {
  const q = localParts(nowMs, tz);
  const offsetMs =
    Date.UTC(q.year, q.month - 1, q.day, q.hour, q.minute, q.second) -
    Math.floor(nowMs / 1000) * 1000;
  const slotOfDay = Math.floor(q.hour / 3);
  const startHour = SLOT_START_HOURS[slotOfDay];
  const nextHour = SLOT_START_HOURS[slotOfDay + 1];
  const slotStartMs = Date.UTC(q.year, q.month - 1, q.day, startHour) - offsetMs;
  const nextSlotMs =
    nextHour === undefined
      ? Date.UTC(q.year, q.month - 1, q.day + 1, 0) - offsetMs
      : Date.UTC(q.year, q.month - 1, q.day, nextHour) - offsetMs;
  const localDayNumber = Math.floor(Date.UTC(q.year, q.month - 1, q.day) / DAY_MS);
  const slotIndex = localDayNumber * SLOT_START_HOURS.length + slotOfDay;
  return { slotStartMs, nextSlotMs, slotOfDay, slotIndex, tz };
};

const formatSlotTime = (msOrIso, tz = getDefaultTz()) =>
  new Date(msOrIso)
    .toLocaleTimeString("en-US", {
      timeZone: tz,
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    })
    .replace(/\s+/g, " ")
    .trim();

module.exports = { getSlot, formatSlotTime, SLOT_START_HOURS };