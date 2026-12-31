<script lang="ts">
  import Following from '#lib/Following.svelte';
  import { t, tn } from '#lib/i18n.svelte.ts';
  import { api } from '#lib/session.svelte.ts';

  /** Everyone with an account, people and bots, newest first and a page at a time. */
  interface Listed {
    username: string;
    bot: boolean;
    createdAt: string;
    games: number;
    online: boolean;
    gameId: string | null;
  }
  interface Page {
    players: Listed[];
    /** Where the next page starts, or null on the last page. */
    next: number | null;
  }

  let online = $state(false);
  let search = $state('');
  let players = $state.raw<Listed[] | null>(null);
  let next = $state<number | null>(null);
  let loading = $state(false);
  let error = $state('');

  const query = $derived(
    `search=${encodeURIComponent(search.trim())}${online ? '&online=true' : ''}`,
  );

  async function load(from: number | null) {
    const asked = query;
    loading = true;
    try {
      const before = from === null ? '' : `&before=${from}`;
      const page = await api<Page>('GET', `/api/players?${asked}${before}`);
      if (asked !== query) return; // The filter changed meanwhile; its own answer is on the way.
      players = from === null ? page.players : [...(players ?? []), ...page.players];
      next = page.next;
      error = '';
    } catch (e) {
      error = (e as Error).message;
    } finally {
      loading = false;
    }
  }

  // The first page reloads whenever the filter changes.
  $effect(() => {
    void query;
    load(null);
  });
</script>

<h1>{t('nav.community')}</h1>

<Following />

<section class="card">
  <div class="filters">
    <button class="button" class:primary={!online} onclick={() => (online = false)}>
      {t('community.everyone')}
    </button>
    <button class="button" class:primary={online} onclick={() => (online = true)}>
      {t('community.online')}
    </button>
    <!-- Applies on Enter or leaving the field, not on every keystroke. -->
    <input
      type="search"
      maxlength="20"
      value={search}
      onchange={(event) => (search = event.currentTarget.value)}
      placeholder={t('community.search')}
      aria-label={t('community.search')}
    />
  </div>

  {#if error}
    <p class="error" role="alert">{error}</p>
  {:else if players === null}
    <p class="muted">{t('common.loading')}</p>
  {:else if players.length === 0}
    <p class="muted">{t('community.none')}</p>
  {:else}
    <ul>
      {#each players as player (player.username)}
        <li>
          <a href="/@{player.username}">{player.username}</a>
          {#if player.bot}<span class="bot-tag">BOT</span>{/if}
          {#if player.gameId}
            <a href="/game/{player.gameId}">{t('nav.watch')}</a>
          {:else if player.online}
            <span class="online">{t('following.online')}</span>
          {/if}
          <span class="muted">
            {tn('profile.games', player.games)} ·
            {t('profile.joined', { date: new Date(player.createdAt).toLocaleDateString() })}
          </span>
        </li>
      {/each}
    </ul>
    {#if next !== null}
      <button class="button more" disabled={loading} onclick={() => load(next)}>
        {t('history.more')}
      </button>
    {/if}
  {/if}
</section>

<style>
  h1 {
    margin-top: 0;
  }

  .filters {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-bottom: 0.75rem;
  }

  .filters input {
    flex: 1 1 10rem;
    padding: 0.3rem 0.5rem;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--surface);
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: flex;
    flex-wrap: wrap;
    gap: 0 0.6rem;
    align-items: center;
    padding: 0.5rem 0;
    border-top: 1px solid var(--border);
  }

  li .muted {
    margin-left: auto;
    font-size: 0.9rem;
  }

  .online {
    color: var(--hint);
    font-size: 0.9rem;
  }

  .more {
    margin-top: 0.75rem;
  }
</style>
