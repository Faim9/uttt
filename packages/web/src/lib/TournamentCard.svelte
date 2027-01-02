<script lang="ts">
  import { i18n, t, tn } from './i18n.svelte.ts';
  import { phaseOf, timing, type Tournament } from './tournament.ts';

  /** The running or next tournament, featured in the lobby. */
  let { tournament, now }: { tournament: Tournament; now: number } = $props();

  const running = $derived(phaseOf(tournament, now) === 'running');
  const starts = $derived(
    new Date(tournament.startsAt).toLocaleString(i18n.language, {
      weekday: 'long',
      hour: 'numeric',
      minute: '2-digit',
    }),
  );
</script>

<a class="card" class:running href="/tournaments/{tournament.id}">
  <span class="muted">{t('tournaments.official')}</span>
  <strong>{tournament.name}</strong>
  <span class="kind">
    {t('lobby.arena', { timeControl: tournament.timeControl })} ·
    {t(tournament.rated ? 'game.rated' : 'game.casual')}
  </span>
  {#if !running}<span class="starts">{starts}</span>{/if}
  <span class="timing">{timing(tournament, now)}</span>
  {#if tournament.players > 1}<span>{tn('tournaments.players', tournament.players)}</span>{/if}
  <span class="button primary">{t('tournament.join')}</span>
</a>

<style>
  a {
    display: grid;
    gap: 0.2rem;
    border: 2px solid var(--accent);
    background: color-mix(in srgb, var(--accent) 8%, var(--surface));
    color: inherit;
    text-decoration: none;
  }

  a:hover {
    background: color-mix(in srgb, var(--accent) 14%, var(--surface));
  }

  strong {
    font-family: var(--font-display);
    font-size: 1.3rem;
    line-height: 1.2;
  }

  .muted {
    font-size: 0.85rem;
  }

  .starts {
    text-transform: capitalize;
  }

  .timing {
    color: var(--accent);
    font-weight: 600;
  }

  .running .timing {
    color: var(--hint);
  }

  .button {
    margin-top: 0.5rem;
    text-align: center;
  }

  /* On phones the card sits above the time controls, so it's kept short. */
  @media (max-width: 860px) {
    a {
      grid-template-columns: 1fr auto;
      column-gap: 1rem;
    }

    a > * {
      grid-column: 1;
    }

    .muted,
    .kind {
      display: none;
    }

    .button {
      grid-row: 1 / span 4;
      grid-column: 2;
      align-self: center;
      margin: 0;
    }
  }
</style>
