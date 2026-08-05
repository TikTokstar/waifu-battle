'use strict';

const { zonedToUtc, zonedParts } = require('./tz');
const state = require('./state');

const DAY_MS = 24 * 60 * 60 * 1000;

function parseSlot(slot) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(slot).trim());
  if (!match) throw new Error(`invalid schedule slot "${slot}" (expected "HH:MM")`);
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) throw new Error(`invalid schedule slot "${slot}"`);
  return { hour, minute };
}

function sameMinute(a, b) {
  return Math.abs(a.getTime() - b.getTime()) < 60 * 1000;
}

// Next publish time that is far enough out, not already taken by another
// upload, and does not push the day over maxUploadsPerDay.
function nextSlot(config, { now = new Date(), taken = null } = {}) {
  const { timezone, slots, maxUploadsPerDay, minLeadMinutes } = config.schedule;
  const parsed = slots.map(parseSlot).sort((a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute));
  if (!parsed.length) throw new Error('schedule.enabled is true but schedule.slots is empty');

  const booked = taken || state.takenSlots(config);
  const earliest = new Date(now.getTime() + (minLeadMinutes || 0) * 60 * 1000);

  for (let dayOffset = 0; dayOffset < 90; dayOffset += 1) {
    const dayAnchor = new Date(now.getTime() + dayOffset * DAY_MS);
    const { year, month, day } = zonedParts(dayAnchor, timezone);

    const bookedThisDay = booked.filter((d) => {
      const p = zonedParts(d, timezone);
      return p.year === year && p.month === month && p.day === day;
    });
    if (bookedThisDay.length >= maxUploadsPerDay) continue;

    // bookedThisDay already accounts for every slot taken on this day, so the
    // per-day cap is checked above and slots are only filtered here.
    for (const slot of parsed) {
      const when = zonedToUtc({ year, month, day, hour: slot.hour, minute: slot.minute }, timezone);
      if (when <= earliest) continue;
      if (booked.some((b) => sameMinute(b, when))) continue;
      return when;
    }
  }

  throw new Error('no free schedule slot found in the next 90 days — widen schedule.slots or raise maxUploadsPerDay');
}

// How many uploads actually hit the API in the last 24h (quota guard).
function uploadsInLast24h(config, now = new Date()) {
  return state
    .all(config)
    .filter((u) => u.status === 'uploaded' && u.uploadedAt)
    .filter((u) => now.getTime() - new Date(u.uploadedAt).getTime() < DAY_MS).length;
}

module.exports = { nextSlot, uploadsInLast24h, parseSlot };
