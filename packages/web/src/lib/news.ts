import type { Key } from './i18n.svelte.ts';

/** News on the home page, newest first. Delete old items with their messages when adding new ones. */
const NEWS: { date: string; text: Key; href: string }[] = [
  { date: '2027-01-02', text: 'news.inbox', href: '/inbox' },
  { date: '2027-01-02', text: 'news.weekly', href: '/tournaments' },
  { date: '2027-01-01', text: 'news.rematch', href: '/@HouseBot' },
  { date: '2026-12-31', text: 'news.community', href: '/community' },
];

/** Old news makes a site look abandoned, so it disappears by itself. */
const FRESH_MS = 60 * 86_400_000;

export const freshNews = () => NEWS.filter(({ date }) => Date.now() - Date.parse(date) < FRESH_MS);

export const SOCIALS = [
  { name: 'TikTok', href: 'https://www.tiktok.com/@uttt_org' },
  { name: 'Instagram', href: 'https://www.instagram.com/uttt_org/' },
  { name: 'YouTube', href: 'https://www.youtube.com/@uttt_org' },
];
