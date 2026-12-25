const { AppError } = require("../middleware/errorHandler");

const SCHEDULE_SLOTS = {
  morning: {
    id: "morning",
    label: "Morning",
    time: "09:00",
    displayTime: "9:00 AM",
    hours: 9,
    minutes: 0,
  },
  afternoon: {
    id: "afternoon",
    label: "Afternoon",
    time: "14:00",
    displayTime: "2:00 PM",
    hours: 14,
    minutes: 0,
  },
  evening: {
    id: "evening",
    label: "Evening",
    time: "18:00",
    displayTime: "6:00 PM",
    hours: 18,
    minutes: 0,
  },
  custom: {
    id: "custom",
    label: "Exact date & time",
    time: null,
    displayTime: "Custom",
    hours: null,
    minutes: null,
  },
};

const PRESET_SLOT_IDS = new Set(["morning", "afternoon", "evening"]);
const VALID_SLOT_IDS = new Set(Object.keys(SCHEDULE_SLOTS));

const listScheduleSlots = () => Object.values(SCHEDULE_SLOTS);

const normalizeSlot = (slot) => {
  if (slot === undefined || slot === null || String(slot).trim() === "") return null;
  const normalized = String(slot).trim().toLowerCase();
  if (!VALID_SLOT_IDS.has(normalized)) {
    throw new AppError(
      "Invalid schedule slot. Choose morning, afternoon, evening, or custom.",
      400
    );
  }
  return normalized;
};

const normalizeTimezoneOffset = (timezoneOffsetMinutes) => {
  if (
    timezoneOffsetMinutes === undefined ||
    timezoneOffsetMinutes === null ||
    String(timezoneOffsetMinutes).trim() === ""
  ) {
    return null;
  }
  const num = Number(timezoneOffsetMinutes);
  return Number.isFinite(num) ? num : null;
};

const pad2 = (n) => String(n).padStart(2, "0");

const formatTimeForOffset = (date, offsetMinutes) => {
  if (Number.isFinite(offsetMinutes)) {
    const local = new Date(date.getTime() - offsetMinutes * 60_000);
    return `${pad2(local.getUTCHours())}:${pad2(local.getUTCMinutes())}`;
  }
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
};

/**
 * Resolve a campaign schedule from either:
 *  - a preset slot (morning / afternoon / evening) + optional scheduleDate (YYYY-MM-DD)
 *  - an explicit ISO/local schedule date-time string (with optional scheduleSlot tag)
 */
const resolveCampaignSchedule = ({
  schedule,
  scheduleSlot,
  scheduleDate,
  timezoneOffsetMinutes,
  now = new Date(),
} = {}) => {
  const normalizedSlot = normalizeSlot(scheduleSlot);
  const hasExplicitSchedule =
    schedule !== undefined && schedule !== null && String(schedule).trim() !== "";
  const parsedOffset = normalizeTimezoneOffset(timezoneOffsetMinutes);

  if (hasExplicitSchedule) {
    const scheduledAt = new Date(schedule);
    if (Number.isNaN(scheduledAt.getTime())) {
      throw new AppError("A valid campaign schedule date and time is required.", 400);
    }

    const slot = normalizedSlot || "custom";
    const scheduleTime = PRESET_SLOT_IDS.has(slot)
      ? SCHEDULE_SLOTS[slot].time
      : formatTimeForOffset(scheduledAt, parsedOffset);

    return {
      scheduledAt,
      schedule: scheduledAt.toISOString(),
      scheduleSlot: slot,
      scheduleTime,
      timezoneOffsetMinutes: parsedOffset,
    };
  }

  if (normalizedSlot && PRESET_SLOT_IDS.has(normalizedSlot)) {
    const slotDef = SCHEDULE_SLOTS[normalizedSlot];
    const offsetMin = parsedOffset !== null ? parsedOffset : now.getTimezoneOffset();

    let year;
    let monthIndex;
    let day;

    if (scheduleDate !== undefined && scheduleDate !== null && String(scheduleDate).trim() !== "") {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(scheduleDate).trim());
      if (!match) {
        throw new AppError("scheduleDate must be in YYYY-MM-DD format.", 400);
      }
      year = Number(match[1]);
      monthIndex = Number(match[2]) - 1;
      day = Number(match[3]);
      const check = new Date(Date.UTC(year, monthIndex, day));
      if (
        check.getUTCFullYear() !== year ||
        check.getUTCMonth() !== monthIndex ||
        check.getUTCDate() !== day
      ) {
        throw new AppError("A valid scheduleDate is required.", 400);
      }
    } else {
      const localNow = new Date(now.getTime() - offsetMin * 60_000);
      year = localNow.getUTCFullYear();
      monthIndex = localNow.getUTCMonth();
      day = localNow.getUTCDate();
    }

    let utcMs =
      Date.UTC(year, monthIndex, day, slotDef.hours, slotDef.minutes, 0, 0) +
      offsetMin * 60_000;

    // If no date was specified and today's slot has already passed, roll to tomorrow.
    if (!scheduleDate && utcMs <= now.getTime()) {
      utcMs =
        Date.UTC(year, monthIndex, day + 1, slotDef.hours, slotDef.minutes, 0, 0) +
        offsetMin * 60_000;
    }

    const scheduledAt = new Date(utcMs);
    return {
      scheduledAt,
      schedule: scheduledAt.toISOString(),
      scheduleSlot: normalizedSlot,
      scheduleTime: slotDef.time,
      timezoneOffsetMinutes: offsetMin,
    };
  }

  if (normalizedSlot === "custom") {
    throw new AppError("A valid campaign schedule date and time is required.", 400);
  }

  return {
    scheduledAt: null,
    schedule: null,
    scheduleSlot: null,
    scheduleTime: null,
    timezoneOffsetMinutes: parsedOffset,
  };
};

const resolveStepTime = (step, fallbackSlot = null) => {
  const stepSlot = step?.scheduleSlot || step?.timeSlot;
  if (stepSlot && PRESET_SLOT_IDS.has(String(stepSlot).toLowerCase())) {
    const def = SCHEDULE_SLOTS[String(stepSlot).toLowerCase()];
    return { hours: def.hours, minutes: def.minutes };
  }

  if (step?.time) {
    const [hours, minutes] = String(step.time).split(":").map(Number);
    if (
      Number.isInteger(hours) &&
      Number.isInteger(minutes) &&
      hours >= 0 &&
      hours <= 23 &&
      minutes >= 0 &&
      minutes <= 59
    ) {
      return { hours, minutes };
    }
  }

  if (fallbackSlot && PRESET_SLOT_IDS.has(String(fallbackSlot).toLowerCase())) {
    const def = SCHEDULE_SLOTS[String(fallbackSlot).toLowerCase()];
    return { hours: def.hours, minutes: def.minutes };
  }

  // Intentionally returns null for "custom" (no fixed preset hour) so follow-up
  // steps without an explicit step.time keep the campaign's original send time.
  return null;
};

/**
 * Compute the UTC nextRunAt timestamp for a follow-up sequence step, applying
 * the campaign owner's stored timezoneOffsetMinutes so preset slots fire at the
 * intended local time even when the server runs in UTC.
 */
const computeNextStepRunAt = ({
  startedAt,
  step,
  fallbackSlot = null,
  timezoneOffsetMinutes = null,
} = {}) => {
  const baseDate = startedAt instanceof Date ? startedAt : new Date(startedAt);
  const days = Number(step?.day || 0);
  const nextRunAt = new Date(baseDate.getTime() + days * 24 * 60 * 60 * 1000);
  const stepTime = resolveStepTime(step, fallbackSlot);

  if (!stepTime) {
    return nextRunAt;
  }

  const parsedOffset = normalizeTimezoneOffset(timezoneOffsetMinutes);
  if (parsedOffset !== null) {
    const localMs = nextRunAt.getTime() - parsedOffset * 60_000;
    const localDate = new Date(localMs);
    const utcMs =
      Date.UTC(
        localDate.getUTCFullYear(),
        localDate.getUTCMonth(),
        localDate.getUTCDate(),
        stepTime.hours,
        stepTime.minutes,
        0,
        0
      ) +
      parsedOffset * 60_000;
    return new Date(utcMs);
  }

  // Fallback for legacy campaigns created before timezoneOffsetMinutes was stored.
  nextRunAt.setHours(stepTime.hours, stepTime.minutes, 0, 0);
  return nextRunAt;
};

module.exports = {
  SCHEDULE_SLOTS,
  PRESET_SLOT_IDS,
  VALID_SLOT_IDS,
  listScheduleSlots,
  normalizeSlot,
  normalizeTimezoneOffset,
  resolveCampaignSchedule,
  resolveStepTime,
  computeNextStepRunAt,
};