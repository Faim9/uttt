<script lang="ts">
  import { replaceState } from '$app/navigation';
  import { page } from '$app/state';
  import {
    categoryOf,
    puzzleStart,
    TIME_CONTROLS,
    type GameState,
    type PoolTimeControl,
    type Position,
    type Puzzle,
  } from '@uttt/core';
  import { onMount } from 'svelte';
  import Board from '#lib/Board.svelte';
  import Correspondence from '#lib/Correspondence.svelte';
  import DemoBoard from '#lib/DemoBoard.svelte';
  import FollowingList from '#lib/Following.svelte';
  import FriendChallenge from '#lib/FriendChallenge.svelte';
  import GameCard from '#lib/GameCard.svelte';
  import News from '#lib/News.svelte';
  import { resultText } from '#lib/game.ts';
  import { around, t, tn } from '#lib/i18n.svelte.ts';
  import { learned, newcomer } from '#lib/newcomer.svelte.ts';
  import { preference, preferRated, search, startSearch, stopSearch } from '#lib/search.svelte.ts';
  import { api, session, socket } from '#lib/session.svelte.ts';
  import { phaseOf, type Tournament } from '#lib/tournament.ts';
  import TournamentCard from '#lib/TournamentCard.svelte';

  let now = $state(Date.now());
  let friend: FriendChallenge | undefined = $state();
  /**
   * Players in games, players waiting per pool (`3+2`, `3+2 rated`), and a game to show (the strongest
   * live one, or the last one played), refreshed every few seconds.
   */
  let activity = $state<{
    playing: number;
    seeking: Record<string, number>;
    featured: { live: boolean; game: GameState } | null;
  }>({ playing: 0, seeking: {}, featured: null });
  let activityAt = $state(0);

  /** The running tournament, or the next one within a week, to feature in the lobby. */
  let tournament = $state<Tournament | null>(null);
  let daily = $state<Position | null>(null);
  let showCorrespondence = $state(false);

  const ALONE_MS = 20_000;
  const ACTIVITY_MS = 3000;

  /** Why rated play is unavailable, if it is (unknown until the session has loaded). */
  const ratedBlocker = $derived(
    !session.ready
      ? null
      : !session.user
        ? 'signin'
        : !session.user.emailVerified
          ? 'verify'
          : null,
  );

  const canRate = $derived(session.ready && !ratedBlocker);
  /** What the lobby is set to: the running search, or else the player's preference. */
  const rated = $derived(search.pool ? search.rated : canRate && preference.rated);

  let linkSent = $state('');
  async function sendLink() {
    const { email } = await api<{ email: string }>('POST', '/api/account/verify-email');
    linkSent = t('account.linkSent', { email });
  }

  onMount(() => {
    const refresh = () =>
      api<typeof activity>('GET', '/api/lobby').then(
        (loaded) => {
          activity = loaded;
          activityAt = Date.now();
        },
        () => {}, // A missed refresh is fine; the next one catches up.
      );
    refresh();
    const timers = [setInterval(refresh, ACTIVITY_MS), setInterval(() => (now = Date.now()), 1000)];
    api<{ current: Tournament[] }>('GET', '/api/tournaments').then(
      ({ current: all }) => {
        // Only the site's own tournaments are featured; players' ones are on the tournaments page.
        const current = all.filter((t) => t.official);
        const soon = (t: Tournament) => Date.parse(t.startsAt) - Date.now() < 7 * 86_400_000;
        tournament =
          current.find((t) => phaseOf(t, Date.now()) === 'running') ?? current.find(soon) ?? null;
      },
      () => {},
    );
    api<Puzzle>('GET', '/api/puzzles/daily').then(
      (puzzle) => (daily = puzzleStart(puzzle).position),
      () => {},
    );

    // "New opponent" after a game links here (`/?seek=3+2&rated`) to start looking straight away.
    const pool = TIME_CONTROLS.find((tc) => tc === page.url.searchParams.get('seek'));
    if (pool) {
      startSearch(pool, page.url.searchParams.has('rated'));
      replaceState('/', {});
    }
    return () => timers.forEach(clearInterval);
  });

  /** Others waiting in a pool, of the chosen kind unless told otherwise, not counting you. */
  function waiting(pool: PoolTimeControl, inRated = rated): number {
    const count = activity.seeking[inRated ? `${pool} rated` : pool] ?? 0;
    return search.pool === pool && search.rated === inRated ? Math.max(0, count - 1) : count;
  }

  /** The pool of a kind where most others wait, if anyone does. */
  const busiest = (inRated: boolean) =>
    TIME_CONTROLS.filter((pool) => waiting(pool, inRated) > 0).sort(
      (a, b) => waiting(b, inRated) - waiting(a, inRated),
    )[0];

  /**
   * "Play now" joins a pool where someone is already waiting, so players meet: a rated one first, if that's
   * what the player wants, else a casual one. Nobody who chose casual lands in a rated game.
   */
  const quick = $derived.by(() => {
    const ratedPool = rated ? busiest(true) : undefined;
    if (ratedPool) return { pool: ratedPool, rated: true };
    const casualPool = busiest(false);
    return casualPool ? { pool: casualPool, rated: false } : { pool: '3+2' as const, rated };
  });
  /** Someone to play right now, for a player waiting alone for a rated game. */
  const casualPool = $derived(search.pool && search.rated ? busiest(false) : undefined);

  const searchedFor = $derived(Math.floor((now - search.since) / 1000));
  /** Others looking for a game, not counting you. */
  const lookingCount = $derived(
    Object.values(activity.seeking).reduce((sum, n) => sum + n, 0) - (search.pool ? 1 : 0),
  );

  /** One click starts looking for an opponent; clicking the same time control again stops. */
  function seek(pool: PoolTimeControl) {
    if (search.pool === pool) stopSearch();
    else startSearch(pool, rated);
  }
</script>

<div class="lobby">
  <section class="intro">
    <h1>Ultimate Tic-Tac-Toe</h1>
    <p class="muted">{t('lobby.tagline')}</p>
    <p class="activity">
      {#if activity.playing + lookingCount > 0}
        <span class="live" aria-hidden="true"></span>
        {t('lobby.activity', { playing: activity.playing, looking: lookingCount })}
      {:else}
        {t('lobby.quiet')}
      {/if}
    </p>
  </section>

  <aside class="side">
    {#if tournament}<div class="arena"><TournamentCard {tournament} {now} /></div>{/if}
    <div class="news"><News /></div>
  </aside>

  <section class="pairing" aria-label={t('nav.play')}>
    {#if newcomer.show}
      <div class="welcome">
        <p>
          <strong>{t('lobby.newHere')}</strong>
          {t('lobby.learnPitch')}
        </p>
        <a class="button primary" href="/learn">{t('lobby.learnToPlay')}</a>
        <button class="dismiss" onclick={learned}>{t('lobby.knowRules')}</button>
      </div>
    {/if}

    <div class="mode">
      <div class="toggle" role="group" aria-label={t('lobby.gameType')}>
        <button aria-pressed={!rated} disabled={!!search.pool} onclick={() => preferRated(false)}>
          {t('game.casual')}
        </button>
        <button
          aria-pressed={rated}
          disabled={!!search.pool || ratedBlocker !== null}
          onclick={() => preferRated(true)}
        >
          {t('game.rated')}
        </button>
      </div>
      {#if ratedBlocker === 'signin'}
        {@const [before, after] = around('lobby.signInToRate', 'link')}
        <span class="muted">{before}<a href="/login">{t('nav.signIn')}</a>{after}</span>
      {/if}
    </div>

    {#if ratedBlocker === 'verify'}
      <div class="notice">
        {#if linkSent}
          <p role="status">{linkSent} {t('lobby.checkSpam')}</p>
        {:else}
          <p>{t('account.confirm')} {t('lobby.checkSpam')}</p>
          <button class="button" onclick={sendLink}>{t('account.sendLink')}</button>
        {/if}
      </div>
    {/if}

    {#if casualPool}
      <div class="notice">
        <p>{t('lobby.casualWaiting', { pool: casualPool })}</p>
        <button class="button primary" onclick={() => startSearch(casualPool, false)}>
          {t('lobby.playThem')}
        </button>
      </div>
    {/if}

    <button
      class="button primary play-now"
      disabled={!socket.connected || search.pool !== null}
      onclick={() => startSearch(quick.pool, quick.rated)}
    >
      {t('lobby.playNow')}
      <span>
        {quick.pool} · {t(quick.rated ? 'game.rated' : 'game.casual')} ·
        {waiting(quick.pool, quick.rated) > 0
          ? tn('lobby.waiting', waiting(quick.pool, quick.rated))
          : t('lobby.meetingPoint')}
      </span>
    </button>

    <div class="pools">
      {#each TIME_CONTROLS as timeControl (timeControl)}
        {@const others = waiting(timeControl)}
        <button
          class="pool"
          class:searching={search.pool === timeControl}
          disabled={!socket.connected || (search.pool !== null && search.pool !== timeControl)}
          onclick={() => seek(timeControl)}
        >
          <strong>{timeControl}</strong>
          {#if search.pool === timeControl}
            <span class="status">{t('lobby.searching', { s: searchedFor })}</span>
            <span class="cancel">{t('lobby.clickToCancel')}</span>
          {:else}
            <span class="status">{t(`category.${categoryOf(timeControl)}`)}</span>
          {/if}
          {#if others > 0}
            <span class="badge">{tn('lobby.waiting', others)}</span>
          {/if}
        </button>
      {/each}
      <!-- The other ways to play complete the grid. -->
      <button class="pool other" onclick={() => friend?.open()}>
        <strong>{t('lobby.friend')}</strong>
        <span class="status">{t('lobby.sendLink')}</span>
      </button>
      <a class="pool other" href="/computer">
        <strong>{t('nav.computer')}</strong>
        <span class="status">{t('lobby.sixLevels')}</span>
      </a>
      <button
        class="pool other"
        aria-expanded={showCorrespondence}
        onclick={() => (showCorrespondence = !showCorrespondence)}
      >
        <strong>{t('lobby.days')}</strong>
        <span class="status">{t('lobby.perMove')}</span>
      </button>
    </div>

    {#if search.error}
      <p class="error" role="alert">{search.error}</p>
    {:else if search.pool && !casualPool && now - search.since > ALONE_MS}
      {@const [before, after] = around('lobby.alone', 'link', { pool: search.pool })}
      <p class="alone">
        {before}<a href="/computer">{t('lobby.playComputerWhileWaiting')}</a>{after}
      </p>
    {:else if !socket.connected && session.ready}
      <p class="muted">{t('lobby.connecting')}</p>
    {/if}

    <Correspondence {rated} expanded={showCorrespondence} />
  </section>

  <aside class="previews">
    {#if activity.featured}
      {@const { live, game } = activity.featured}
      <GameCard {game} {now} receivedAt={activityAt}>
        <h2 class="preview-title">
          {#if live}
            <span class="live" aria-hidden="true"></span> {t('lobby.liveNow')}
          {:else}
            {t('lobby.lastGame')} · <span class="muted">{resultText(game)}</span>
          {/if}
        </h2>
      </GameCard>
    {/if}
    {#if daily}
      <article class="card puzzle">
        <h2 class="preview-title">{t('lobby.dailyPuzzle')}</h2>
        <div class="preview-board">
          <Board position={daily} disabled silent />
          <a class="cover" href="/puzzles?id=daily" aria-label={t('lobby.solveDaily')}></a>
        </div>
        <p>{t('puzzle.task', { side: daily.turn.toUpperCase() })}</p>
      </article>
    {/if}
    <FollowingList />
  </aside>
</div>

<FriendChallenge bind:this={friend} {canRate} />

{#if newcomer.show}
  <section class="rules-section">
    <div class="card demo">
      <DemoBoard />
    </div>
    <div class="card rules">
      <h2>{t('rules.title')}</h2>
      <ol>
        <li>{t('rules.boards')}</li>
        <li><strong>{t('rules.sendLead')}</strong> {t('rules.send')}</li>
        <li>{t('rules.free')}</li>
        <li>{t('rules.win')}</li>
      </ol>
      <a class="button primary" href="/learn">{t('rules.learn')}</a>
    </div>
  </section>
{/if}

<style>
  .lobby {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 19rem;
    grid-template-areas:
      'intro side'
      'pairing side'
      'pairing previews';
    grid-template-rows: auto auto 1fr;
    gap: 1.25rem 1.5rem;
    margin-bottom: 2.5rem;
  }

  .intro {
    grid-area: intro;
  }

  .side {
    grid-area: side;
    display: grid;
    gap: 1rem;
    align-content: start;
  }

  h1 {
    margin: 0.5rem 0 0.25rem;
    font-size: clamp(2rem, 5vw, 3rem);
    line-height: 1.1;
  }

  .intro p {
    margin: 0;
    font-size: 1.1rem;
  }

  .pairing {
    grid-area: pairing;
    display: grid;
    gap: 0.9rem;
    align-content: start;
  }

  .mode {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem 1rem;
    align-items: center;
  }

  .toggle {
    display: inline-flex;
    padding: 3px;
    border: var(--border-width) solid var(--border);
    border-radius: 999px;
    background: var(--surface);
  }

  .toggle button {
    padding: 0.3rem 1rem;
    border: 0;
    border-radius: 999px;
    background: none;
    font-weight: 500;
    cursor: pointer;
  }

  .toggle button[aria-pressed='true'] {
    background: var(--accent);
    color: var(--accent-text);
  }

  .toggle button:disabled:not([aria-pressed='true']) {
    opacity: 0.45;
    cursor: default;
  }

  .activity {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    margin: 0.5rem 0 0;
    font-weight: 500;
  }

  .live {
    width: 0.55rem;
    height: 0.55rem;
    border-radius: 50%;
    background: var(--hint);
    animation: pulse 2s ease-in-out infinite;
  }

  @keyframes pulse {
    50% {
      opacity: 0.35;
    }
  }

  .play-now {
    display: grid;
    padding: 0.8rem 1rem;
    font-size: 1.2rem;
    font-weight: 700;
    text-align: center;
  }

  .play-now span {
    font-size: 0.85rem;
    font-weight: 400;
    opacity: 0.85;
  }

  .badge {
    margin-top: 0.25rem;
    padding: 0.05rem 0.5rem;
    border-radius: 999px;
    background: color-mix(in srgb, var(--hint) 18%, transparent);
    font-size: 0.8rem;
    font-weight: 600;
  }

  .alone {
    margin: 0;
    padding: 0.6rem 0.8rem;
    border-left: 4px solid var(--accent);
    border-radius: 4px;
    background: var(--surface);
  }

  .notice {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem 1rem;
    align-items: center;
    padding: 0.6rem 0.8rem;
    border-left: 4px solid var(--accent);
    border-radius: 4px;
    background: var(--surface);
  }

  .notice p {
    flex: 1 1 16rem;
    margin: 0;
  }

  .pools {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.75rem;
  }

  .pool {
    display: grid;
    gap: 0.15rem;
    justify-items: center;
    align-content: center;
    aspect-ratio: 5 / 4;
    padding: 1rem 0.5rem;
    border: var(--border-width) solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
    box-shadow: var(--shadow), var(--depth);
    cursor: pointer;
    transition:
      transform 0.15s,
      border-color 0.15s,
      opacity 0.15s;
  }

  .pool strong {
    font-family: var(--font-display);
    font-size: clamp(1.6rem, 4vw, 2.5rem);
    font-weight: var(--display-weight);
    line-height: 1.1;
  }

  .pool .status {
    color: var(--muted);
    text-transform: capitalize;
  }

  .pool:hover:enabled,
  a.pool:hover {
    border-color: var(--accent);
    transform: translateY(-2px);
  }

  .pool:disabled {
    opacity: 0.4;
    cursor: default;
  }

  .pool.searching {
    border-color: var(--accent);
    animation: searching 1.6s ease-in-out infinite;
  }

  .pool.searching .status {
    color: var(--text);
    text-transform: none;
  }

  .cancel {
    font-size: 0.8rem;
    color: var(--muted);
  }

  @keyframes searching {
    50% {
      box-shadow: 0 0 0 6px color-mix(in srgb, var(--accent) 25%, transparent);
    }
  }

  .error {
    margin: 0;
    color: var(--blunder);
  }

  .welcome {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem 1rem;
    align-items: center;
    padding: 1rem 1.1rem;
    border: 2px solid var(--accent);
    border-radius: var(--radius);
    background: color-mix(in srgb, var(--accent) 10%, var(--surface));
  }

  .welcome p {
    flex: 1 1 16rem;
    margin: 0;
  }

  .welcome strong {
    display: block;
    font-size: 1.15rem;
  }

  .dismiss {
    padding: 0;
    border: 0;
    background: none;
    color: var(--muted);
    text-decoration: underline;
    cursor: pointer;
  }

  .pool.other {
    background: var(--raised);
    color: inherit;
    text-decoration: none;
  }

  .pool.other strong {
    font-size: clamp(1rem, 3vw, 1.8rem);
  }

  .pool.other .status {
    text-transform: none;
  }

  .pool[aria-expanded='true'] {
    border-color: var(--accent);
  }

  .previews {
    grid-area: previews;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1rem;
    align-content: start;
  }

  .preview-title {
    display: flex;
    flex-wrap: wrap;
    gap: 0 0.4rem;
    align-items: center;
    margin: 0;
    font-size: 0.85rem;
  }

  .puzzle {
    display: grid;
    gap: 0.5rem;
    align-content: start;
  }

  .puzzle p {
    margin: 0;
    font-weight: 600;
  }

  .preview-board {
    position: relative;
  }

  /* The board opens the puzzle; a link can't wrap the board's cells, so it lies on top. */
  .cover {
    position: absolute;
    inset: 0;
    border-radius: var(--radius);
  }

  .cover:hover {
    box-shadow: inset 0 0 0 3px var(--accent);
  }

  .rules-section {
    display: grid;
    grid-template-columns: minmax(0, 22rem) minmax(0, 1fr);
    gap: 1.5rem;
    align-items: start;
  }

  .rules ol {
    padding-left: 1.25rem;
  }

  .rules li {
    margin-bottom: 0.4rem;
  }

  @media (min-width: 1400px) {
    .lobby {
      grid-template-columns: 19rem minmax(0, 1fr) 22rem;
      grid-template-areas:
        'side intro previews'
        'side pairing previews';
      grid-template-rows: auto 1fr;
    }

    .pool {
      aspect-ratio: 3 / 2;
    }
  }

  @media (max-width: 860px) {
    .lobby {
      grid-template-columns: minmax(0, 1fr);
      grid-template-areas: 'intro' 'arena' 'pairing' 'news' 'previews';
      grid-template-rows: none;
    }

    /* The tournament goes above the time controls, the news below them. */
    .side {
      display: contents;
    }

    .arena {
      grid-area: arena;
    }

    .news {
      grid-area: news;
    }

    /* The live game and the daily puzzle side by side where there's room (tablets), stacked on phones. */
    .previews {
      grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
    }

    .previews > :global(*) {
      min-width: 0;
    }

    .rules-section {
      grid-template-columns: minmax(0, 1fr);
    }

    .demo {
      max-width: 22rem;
      width: 100%;
      justify-self: center;
    }
  }
</style>
