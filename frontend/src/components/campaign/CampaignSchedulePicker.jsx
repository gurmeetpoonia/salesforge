import React from "react";
import { Sun, Sunset, Moon, Clock, ShieldCheck, AlertCircle } from "lucide-react";

export const SCHEDULE_SLOTS = [
  {
    id: "morning",
    label: "Morning",
    time: "09:00",
    displayTime: "9:00 AM",
    hours: 9,
    minutes: 0,
    Icon: Sun,
  },
  {
    id: "afternoon",
    label: "Afternoon",
    time: "14:00",
    displayTime: "2:00 PM",
    hours: 14,
    minutes: 0,
    Icon: Sunset,
  },
  {
    id: "evening",
    label: "Evening",
    time: "18:00",
    displayTime: "6:00 PM",
    hours: 18,
    minutes: 0,
    Icon: Moon,
  },
  {
    id: "custom",
    label: "Exact date & time",
    time: null,
    displayTime: "Custom",
    hours: null,
    minutes: null,
    Icon: Clock,
  },
];

const SLOT_BY_ID = new Map(SCHEDULE_SLOTS.map((s) => [s.id, s]));

const pad2 = (n) => String(n).padStart(2, "0");

export const getLocalDateString = (date = new Date()) =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;

export const getLocalDateTimeString = (date = new Date()) =>
  `${getLocalDateString(date)}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;

export const getDefaultSlotDate = (slotId, now = new Date()) => {
  const slot = SLOT_BY_ID.get(String(slotId || "").toLowerCase());
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (!slot || slot.hours === null) {
    return getLocalDateString(base);
  }
  const candidate = new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate(),
    slot.hours,
    slot.minutes,
    0,
    0
  );
  if (candidate.getTime() <= now.getTime()) {
    base.setDate(base.getDate() + 1);
  }
  return getLocalDateString(base);
};

export const computeScheduledDateTime = ({
  scheduleSlot,
  scheduleDate,
  exactSchedule,
} = {}) => {
  const slotId = String(scheduleSlot || "custom").toLowerCase();
  const slot = SLOT_BY_ID.get(slotId);

  if (slotId === "custom" || !slot || slot.hours === null) {
    if (!exactSchedule) return null;
    const parsed = new Date(exactSchedule);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  if (!scheduleDate) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(scheduleDate).trim());
  if (!match) return null;
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);
  const candidate = new Date(year, monthIndex, day, slot.hours, slot.minutes, 0, 0);
  return Number.isNaN(candidate.getTime()) ? null : candidate;
};

export const formatSlotBadge = (scheduleSlot) => {
  const slot = SLOT_BY_ID.get(String(scheduleSlot || "").toLowerCase());
  if (!slot || slot.id === "custom") return null;
  return `${slot.label} · ${slot.displayTime}`;
};

export const detectSlotFromCampaign = (campaign) => {
  const saved = String(campaign?.conditions?.scheduleSlot || "").toLowerCase();
  if (SLOT_BY_ID.has(saved)) return saved;
  if (campaign?.conditions?.schedule) return "custom";
  return "morning";
};

const inputCls =
  "w-full min-w-0 rounded-xl border border-slate-200/80 bg-white/80 px-3 py-2 text-sm text-slate-900 shadow-sm outline-none transition focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 dark:border-white/10 dark:bg-white/[0.06] dark:text-slate-100";

export default function CampaignSchedulePicker({
  scheduleSlot = "morning",
  scheduleDate = "",
  exactSchedule = "",
  onChange,
  allowPast = false,
  label = "Send time slot",
}) {
  const activeSlot = SLOT_BY_ID.has(scheduleSlot) ? scheduleSlot : "custom";
  const resolved = computeScheduledDateTime({
    scheduleSlot: activeSlot,
    scheduleDate,
    exactSchedule,
  });
  const isPast = Boolean(resolved && resolved.getTime() <= Date.now());
  const todayStr = getLocalDateString();

  const handleSlotClick = (slotId) => {
    if (slotId === "custom") {
      const nextExact =
        exactSchedule && (!allowPast ? new Date(exactSchedule) > new Date() : true)
          ? exactSchedule
          : getLocalDateTimeString(new Date(Date.now() + 65 * 1000));
      const parsed = computeScheduledDateTime({
        scheduleSlot: "custom",
        exactSchedule: nextExact,
      });
      onChange?.({
        scheduleSlot: "custom",
        scheduleDate: nextExact.slice(0, 10),
        exactSchedule: nextExact,
        schedule: parsed ? parsed.toISOString() : "",
      });
      return;
    }

    let nextDate = scheduleDate || getDefaultSlotDate(slotId);
    const tryDate = computeScheduledDateTime({
      scheduleSlot: slotId,
      scheduleDate: nextDate,
    });
    if (!allowPast && (!tryDate || tryDate.getTime() <= Date.now())) {
      nextDate = getDefaultSlotDate(slotId);
    }
    const parsed = computeScheduledDateTime({
      scheduleSlot: slotId,
      scheduleDate: nextDate,
    });
    onChange?.({
      scheduleSlot: slotId,
      scheduleDate: nextDate,
      exactSchedule: parsed ? getLocalDateTimeString(parsed) : "",
      schedule: parsed ? parsed.toISOString() : "",
    });
  };

  const handleDateChange = (nextDate) => {
    const parsed = computeScheduledDateTime({
      scheduleSlot: activeSlot,
      scheduleDate: nextDate,
    });
    onChange?.({
      scheduleSlot: activeSlot,
      scheduleDate: nextDate,
      exactSchedule: parsed ? getLocalDateTimeString(parsed) : "",
      schedule: parsed ? parsed.toISOString() : "",
    });
  };

  const handleExactChange = (nextExact) => {
    const parsed = computeScheduledDateTime({
      scheduleSlot: "custom",
      exactSchedule: nextExact,
    });
    onChange?.({
      scheduleSlot: "custom",
      scheduleDate: nextExact ? nextExact.slice(0, 10) : "",
      exactSchedule: nextExact,
      schedule: parsed ? parsed.toISOString() : "",
    });
  };

  return (
    <div className="space-y-3">
      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
        {label}
      </label>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {SCHEDULE_SLOTS.map(({ id, label: slotLabel, displayTime, Icon }) => {
          const selected = activeSlot === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => handleSlotClick(id)}
              aria-pressed={selected}
              className={`flex flex-col items-start gap-1 rounded-xl border px-3 py-2.5 text-left transition ${
                selected
                  ? "border-teal-500 bg-teal-500/10 text-teal-700 shadow-sm ring-1 ring-teal-500/30 dark:border-teal-400 dark:bg-teal-500/15 dark:text-teal-300"
                  : "border-slate-200/80 bg-white/70 text-slate-700 hover:border-teal-400/60 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200 dark:hover:border-white/25"
              }`}
            >
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                <Icon className="h-3.5 w-3.5 shrink-0" />
                {slotLabel}
              </span>
              <span className="text-[11px] opacity-80">{displayTime}</span>
            </button>
          );
        })}
      </div>

      {activeSlot !== "custom" ? (
        <div className="max-w-xs">
          <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
            Send date
          </label>
          <input
            type="date"
            min={allowPast ? undefined : todayStr}
            value={scheduleDate}
            onChange={(e) => handleDateChange(e.target.value)}
            className={inputCls}
            required
          />
        </div>
      ) : (
        <div className="max-w-xs">
          <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
            Exact date &amp; time
          </label>
          <input
            type="datetime-local"
            min={allowPast ? undefined : getLocalDateTimeString(new Date())}
            value={exactSchedule}
            onChange={(e) => handleExactChange(e.target.value)}
            className={inputCls}
            required
          />
        </div>
      )}

      {resolved && (
        <p
          className={`flex items-center gap-1.5 text-xs font-medium ${
            isPast && !allowPast
              ? "text-amber-600 dark:text-amber-400"
              : "text-slate-600 dark:text-slate-300"
          }`}
        >
          {isPast && !allowPast ? (
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <Clock className="h-3.5 w-3.5 shrink-0 text-teal-600 dark:text-teal-400" />
          )}
          <span>
            {isPast && !allowPast
              ? "Selected time is in the past — choose a future date or time slot."
              : `Will dispatch on ${resolved.toLocaleString(undefined, {
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}`}
          </span>
        </p>
      )}

      <p className="flex items-start gap-1.5 rounded-xl border border-teal-500/20 bg-teal-500/5 px-3 py-2 text-[11px] leading-relaxed text-slate-600 dark:border-teal-400/20 dark:bg-teal-500/10 dark:text-slate-300">
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal-600 dark:text-teal-400" />
        <span>
          Unsubscribed, suppressed/Do-Not-Contact, replied, and hard-bounced leads are excluded automatically and re-checked again at the exact moment each email sends.
        </span>
      </p>
    </div>
  );
}