/**
 * Link previews. Reddit, Discord, WhatsApp and the like don't run the app: they read Open Graph tags from the
 * page's HTML. So the server fills in each page's title, description and board image before sending it.
 * Search engines read the same tags, plus the sitemap; pages that don't exist answer 404, so they drop them.
 */

import {
  formatMove,
  formatPosition,
  initialPosition,
  isLegal,
  parseMove,
  parsePosition,
  play,
  puzzleStart,
  RATING_KINDS,
  replay,
  resultText,
  type GamePlayer,
  type Position,
} from '@uttt/core';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { boardImage } from './board-image.ts';
import type { Hub } from './hub.ts';
import { toState, type Store } from './store.ts';

interface Preview {
  title: string;
  description: string;
  /** The board in the image. */
  position: Position;
  lastMove: number | null;
}

const SITE = {
  title: 'UTTT · Ultimate Tic-Tac-Toe',
  description:
    'Play Ultimate Tic-Tac-Toe online: rated games, a strong engine, and game review. Free and open source.',
  /** A game in full swing, for pages without a board of their own. */
  position: parsePosition(
    '...ooo..x/o..o..o../..xxoox.o/.x.ooxx../xx..x..ox/x.xx...oo/..x.oox../.x..ox.xo/.xo.o.oxx o 7',
  ),
  lastMove: parseMove('3-7'),
};
/** The pages worth finding in a search engine, by path; the sitemap lists exactly these. */
const PAGES: Record<string, Pick<Preview, 'title' | 'description'>> = {
  '': SITE,
  learn: {
    title: 'Learn · Ultimate Tic-Tac-Toe',
    description:
      'How to play Ultimate Tic-Tac-Toe: learn the rules in six short interactive lessons, one move at a time.',
  },
  computer: {
    title: 'Computer · Ultimate Tic-Tac-Toe',
    description:
      'Play Ultimate Tic-Tac-Toe against the computer, free and without an account: six levels, from easy to very strong.',
  },
  puzzles: {
    title: 'Puzzles · Ultimate Tic-Tac-Toe',
    description:
      'Ultimate Tic-Tac-Toe puzzles: find the move that forces a win. A new daily puzzle, and a puzzle rating.',
  },
  analysis: {
    title: 'Analysis · Ultimate Tic-Tac-Toe',
    description:
      'Analyze any Ultimate Tic-Tac-Toe position with a strong engine: evaluation, best line, and variations.',
  },
  watch: {
    title: 'Watch · Ultimate Tic-Tac-Toe',
    description: 'Watch live Ultimate Tic-Tac-Toe games, move by move.',
  },
  tournaments: {
    title: 'Tournaments · Ultimate Tic-Tac-Toe',
    description: 'Join free Ultimate Tic-Tac-Toe arena tournaments online, or schedule your own.',
  },
  leaderboard: {
    title: 'Leaderboard · Ultimate Tic-Tac-Toe',
    description:
      'The best Ultimate Tic-Tac-Toe players and bots: bullet, blitz, rapid and correspondence ratings.',
  },
  community: {
    title: 'Community · Ultimate Tic-Tac-Toe',
    description: 'Find Ultimate Tic-Tac-Toe players: who is online now, and who just joined.',
  },
};
/** Pages that exist but have nothing for a searcher. */
const OTHER_PAGES = new Set([
  'account',
  'admin',
  'editor',
  'feedback',
  'guidelines',
  'inbox',
  'login',
  'privacy',
  'reset-password',
  'signup',
  'terms',
  'verify-email',
]);
/** Rendered images, kept while they're likely to be fetched again (crawlers often come in groups). */
const CACHED_IMAGES = 100;

const ImageQuery = z.object({
  position: z
    .string()
    .max(100)
    .transform((text, context) => {
      try {
        return parsePosition(text);
      } catch {
        context.addIssue({ code: 'custom', message: 'Invalid position' });
        return z.NEVER;
      }
    }),
  last: z
    .string()
    .regex(/^[1-9]-[1-9]$/)
    .optional(),
});

const named = (player: GamePlayer) =>
  player.username ? `${player.username}${player.rating ? ` (${player.rating})` : ''}` : 'Anonymous';
const kind = (rated: boolean) => (rated ? 'rated' : 'casual');

/** What a shared link to `url` shows, or null when there's no such page. */
function describe(url: URL, store: Store, hub: Hub): Preview | null {
  const [, section = '', id = '', ...rest] = url.pathname.replace(/\/$/, '').split('/');
  const params = url.searchParams;

  if (rest.length > 0) return null;
  if (section === 'game') {
    const row = store.game(id);
    if (!row) return null;
    const game = toState(row);
    return {
      title: `${named(game.players.x)} vs ${named(game.players.o)}`,
      description: `${resultText(game)} · a ${game.timeControl} ${kind(game.rated)} game of Ultimate Tic-Tac-Toe`,
      position: replay(game.moves),
      lastMove: game.moves.at(-1) ?? null,
    };
  }
  if (section === 'puzzles' && !id && params.has('id')) {
    const which = params.get('id') ?? '';
    const puzzle = /^\d+$/.test(which) ? store.puzzle(Number(which)) : undefined;
    if (!puzzle) return null;
    const { position } = puzzleStart(puzzle);
    const daily = puzzle.id === store.dailyPuzzle()?.id;
    return {
      title: daily ? 'Daily puzzle · UTTT' : `Puzzle #${puzzle.id} · UTTT`,
      description: `${position.turn.toUpperCase()} to play and win. Can you find it?`,
      position,
      lastMove: null,
    };
  }
  if (section.startsWith('@')) {
    const user = store.userByName(decodeURIComponent(section.slice(1)));
    if (!user || id) return null;
    const ratings = store.ratings(user.id);
    const shown = RATING_KINDS.map((rated) => {
      const { rating, provisional } = ratings[rated];
      return `${rated === 'puzzle' ? 'Puzzles' : rated[0].toUpperCase() + rated.slice(1)} ${Math.round(rating)}${provisional ? '?' : ''}`;
    });
    return { ...SITE, title: `${user.username} · UTTT`, description: shown.join(' · ') };
  }
  if (section === 'tournaments' && id) {
    const tournament = store.tournament(id);
    if (!tournament) return null;
    return {
      ...SITE,
      title: `${tournament.name} · UTTT`,
      description: `A ${tournament.timeControl} ${kind(tournament.rated)} arena tournament of Ultimate Tic-Tac-Toe. Join in!`,
    };
  }
  if (section === 'challenge') {
    const challenge = hub.challenge(id);
    if (!challenge) return null;
    return {
      ...SITE,
      title: `${challenge.username ?? 'Someone'} challenges you to Ultimate Tic-Tac-Toe`,
      description: `A ${challenge.timeControl} ${kind(challenge.rated)} game. Open the link to play.`,
    };
  }
  if (section === 'analysis' && !id && url.search) {
    const start = params.get('position');
    let position = start ? parsePosition(start) : initialPosition;
    let lastMove = null;
    for (const text of (params.get('moves') ?? '').split(' ').filter(Boolean)) {
      lastMove = parseMove(text);
      if (!isLegal(position, lastMove)) return SITE;
      position = play(position, lastMove);
    }
    return {
      title: 'Analysis board · UTTT',
      description: 'An Ultimate Tic-Tac-Toe position to explore with the engine.',
      position,
      lastMove,
    };
  }
  if (id) return null;
  if (Object.hasOwn(PAGES, section)) return { ...SITE, ...PAGES[section] };
  return OTHER_PAGES.has(section) ? SITE : null;
}

const escape = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** Fills the app's page (200.html) with the preview for `path`, and tells whether there is such a page. */
export function linkPreview(store: Store, hub: Hub, publicUrl: string) {
  return (html: string, path: string): { found: boolean; html: string } => {
    const url = new URL(path, publicUrl);
    let found = true;
    let preview: Preview = SITE;
    try {
      const described = describe(url, store, hub);
      if (described) preview = described;
      else found = false;
    } catch {
      // A malformed link (bad position, bad escape): show the site instead.
    }
    // One address per page, however it was linked; only puzzles differ by their query.
    const canonical = new URL(url.pathname.replace(/(?<=.)\/$/, ''), publicUrl);
    const puzzle = url.pathname === '/puzzles' && url.searchParams.get('id');
    if (puzzle) canonical.searchParams.set('id', puzzle);
    const image = new URL('/api/preview.png', publicUrl);
    image.searchParams.set('position', formatPosition(preview.position));
    if (preview.lastMove !== null) image.searchParams.set('last', formatMove(preview.lastMove));
    const tags = {
      'og:site_name': 'UTTT',
      'og:type': 'website',
      'og:url': url.href,
      'og:title': preview.title,
      'og:description': preview.description,
      'og:image': image.href,
      'og:image:width': '1200',
      'og:image:height': '630',
      'twitter:card': 'summary_large_image',
    };
    const meta = Object.entries(tags)
      .map(([property, content]) => `<meta property="${property}" content="${escape(content)}" />`)
      .join('');
    const link = found ? `<link rel="canonical" href="${escape(canonical.href)}" />` : '';
    const filled = html
      .replace(/<title>[^<]*<\/title>/, `<title>${escape(preview.title)}</title>`)
      .replace(/(<meta\s+name="description"\s+content=")[^"]*/, `$1${escape(preview.description)}`)
      .replace('</head>', `${link}${meta}</head>`);
    return { found, html: filled };
  };
}

/** The board images that previews link to, and what search engines ask for. */
export const previewRoutes =
  (publicUrl: string): FastifyPluginAsync =>
  async (app) => {
    const images = new Map<string, Buffer>();
    const absolute = (path: string) => new URL(path, publicUrl).href;

    app.get('/robots.txt', async (_request, reply) =>
      reply
        .type('text/plain')
        .send(`User-agent: *\nAllow: /\n\nSitemap: ${absolute('/sitemap.xml')}\n`),
    );

    app.get('/sitemap.xml', async (_request, reply) => {
      const urls = Object.keys(PAGES).map(
        (path) => `<url><loc>${absolute(`/${path}`)}</loc></url>`,
      );
      return reply
        .type('application/xml')
        .send(
          `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>`,
        );
    });

    app.get('/api/preview.png', async (request, reply) => {
      const { position, last } = ImageQuery.parse(request.query);
      const key = `${formatPosition(position)} ${last}`;
      let png = images.get(key);
      if (!png) {
        png = boardImage(position, last ? parseMove(last) : null);
        images.set(key, png);
        const oldest = images.keys().next().value;
        if (images.size > CACHED_IMAGES && oldest) images.delete(oldest);
      }
      return reply.type('image/png').header('cache-control', 'public, max-age=86400').send(png);
    });
  };
