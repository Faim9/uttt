import { afterEach, expect, test, vi } from 'vitest';
import { Store } from './store.ts';
import { scheduleWeekly, weeklyStart } from './weekly.ts';

afterEach(() => void vi.useRealTimers());

test('the weekly tournament starts on Sundays at 21:00 in Lisbon', () => {
  const start = (iso: string) => weeklyStart(Date.parse(iso)).toISOString();
  expect(start('2027-01-02T12:00:00Z')).toBe('2027-01-03T21:00:00.000Z');
  expect(start('2027-01-03T21:59:00Z')).toBe('2027-01-03T21:00:00.000Z'); // running
  expect(start('2027-01-03T22:00:00Z')).toBe('2027-01-10T21:00:00.000Z');
  expect(start('2027-07-01T12:00:00Z')).toBe('2027-07-04T20:00:00.000Z'); // summer time
});

test('the weekly tournament is scheduled once, and not again after an admin cancels it', () => {
  vi.useFakeTimers({ now: Date.parse('2027-01-02T12:00:00Z') });
  const store = new Store(':memory:');
  scheduleWeekly(store);
  scheduleWeekly(store);
  const { current } = store.tournamentList();
  const id = '20270103';
  expect(current).toMatchObject([{ id, timeControl: '3+2', rated: true, official: true }]);
  expect(store.cancelTournament(id)).toBe(true);
  store.logAdminAction({ admin: 'boss', action: 'cancel tournament', target: id, details: '' });
  scheduleWeekly(store);
  expect(store.tournamentList().current).toEqual([]);
  store.close();
});
