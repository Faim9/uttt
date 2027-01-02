import type { Store } from './store.ts';

const HOUR_MS = 3_600_000;
const CHECK_MS = 60_000;

/** Sundays at 21:00 in Lisbon, summer or winter time, for an hour. */
const SLOT = 'Sun 21';
const lisbon = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Lisbon',
  weekday: 'short',
  hour: '2-digit',
  hourCycle: 'h23',
});

/** When the weekly tournament running at `now`, or else the next one, starts. */
export function weeklyStart(now: number): Date {
  let hour = Math.floor(now / HOUR_MS) * HOUR_MS;
  while (lisbon.format(hour).replace(',', '') !== SLOT) hour += HOUR_MS;
  return new Date(hour);
}

/**
 * Keeps the site's weekly tournament scheduled, so there's always one coming up. Its ID is its date, so each
 * is made once, and one an admin cancelled stays cancelled.
 */
export function scheduleWeekly(store: Store): void {
  const startsAt = weeklyStart(Date.now());
  const id = startsAt.toISOString().slice(0, 10).replaceAll('-', '');
  if (store.tournament(id) || store.wasCancelled(id)) return;
  store.createTournament({
    id,
    name: 'Weekly Sunday Arena',
    timeControl: '3+2',
    rated: true,
    startsAt,
    endsAt: new Date(startsAt.getTime() + HOUR_MS),
    official: true,
  });
}

export function keepWeeklyScheduled(store: Store): NodeJS.Timeout {
  scheduleWeekly(store);
  return setInterval(() => scheduleWeekly(store), CHECK_MS);
}
