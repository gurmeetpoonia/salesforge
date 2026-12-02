// Unit tests for the Find Leads slot helper (eight 3-hour slots). Run: npm run test:backend
process.env.FIND_LEADS_TZ = "Asia/Kolkata"; // must be set before the helper is loaded

const test = require("node:test");
const assert = require("node:assert/strict");
const { getSlot } = require("../utils/findLeadsSlots");

// UTC timestamp for a given India time (IST = UTC+5:30, no daylight saving).
const ist = (y, m, d, h, min = 0) => Date.UTC(y, m - 1, d, h, min) - 330 * 60 * 1000;

test("08:59 IST is still in the 6am slot", () => {
  const s = getSlot(ist(2026, 12, 2, 8, 59));
  assert.equal(s.slotStartMs, ist(2026, 12, 2, 6, 0));
  assert.equal(s.nextSlotMs, ist(2026, 12, 2, 9, 0));
});

test("09:00 IST starts the 9am slot", () => {
  const s = getSlot(ist(2026, 12, 2, 9, 0));
  assert.equal(s.slotStartMs, ist(2026, 12, 2, 9, 0));
  assert.equal(s.nextSlotMs, ist(2026, 12, 2, 12, 0));
});

test("02:59 IST is in the 12am slot and 03:00 IST starts the 3am slot", () => {
  const a = getSlot(ist(2026, 12, 2, 2, 59));
  assert.equal(a.slotStartMs, ist(2026, 12, 2, 0, 0));
  assert.equal(a.nextSlotMs, ist(2026, 12, 2, 3, 0));
  const b = getSlot(ist(2026, 12, 2, 3, 0));
  assert.equal(b.slotStartMs, ist(2026, 12, 2, 3, 0));
});

test("23:59 IST is in the 9pm slot and the next slot is 12am the next day", () => {
  const s = getSlot(ist(2026, 12, 2, 23, 59));
  assert.equal(s.slotStartMs, ist(2026, 12, 2, 21, 0));
  assert.equal(s.nextSlotMs, ist(2026, 12, 3, 0, 0));
});

test("day rollover works across a month and year end", () => {
  const s = getSlot(ist(2026, 12, 31, 23, 59));
  assert.equal(s.nextSlotMs, ist(2027, 1, 1, 0, 0));
});

test("times inside one slot share the same slot start", () => {
  const a = getSlot(ist(2026, 12, 2, 12, 0));
  const b = getSlot(ist(2026, 12, 2, 14, 59));
  assert.equal(a.slotStartMs, b.slotStartMs);
  assert.equal(a.nextSlotMs, ist(2026, 12, 2, 15, 0));
});

test("each of the eight slots starts at the expected hour", () => {
  for (const h of [0, 3, 6, 9, 12, 15, 18, 21]) {
    assert.equal(getSlot(ist(2026, 12, 2, h, 1)).slotStartMs, ist(2026, 12, 2, h, 0));
  }
});
