import type { PoolTimeControl } from '@uttt/core';
import { socket } from './session.svelte.ts';

/**
 * The quick-pairing search, kept outside any page: players can browse or play the computer while they
 * wait, and the layout takes them to the game when an opponent is found (see SearchBar.svelte).
 */
export const search = $state<{
  pool: PoolTimeControl | null;
  rated: boolean;
  since: number;
  error: string;
}>({ pool: null, rated: false, since: 0, error: '' });

const KEY = 'rated';

/** Whether the player picks rated games when they can: yes until they say otherwise, kept in this browser. */
export const preference = $state({ rated: savedChoice() !== 'false' });

function savedChoice(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null; // Blocked storage: the default applies on every visit.
  }
}

export function preferRated(rated: boolean): void {
  preference.rated = rated;
  try {
    localStorage.setItem(KEY, String(rated));
  } catch {
    // The choice lasts until the page is closed.
  }
}

/** SearchBar sends the seek, and sends it again after a reconnect. */
export function startSearch(pool: PoolTimeControl, rated: boolean): void {
  Object.assign(search, { pool, rated, since: Date.now(), error: '' });
}

export function stopSearch(): void {
  if (search.pool) socket.send({ type: 'cancelSeek' });
  search.pool = null;
}
