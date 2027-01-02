<script lang="ts">
  import type { Message } from '@uttt/core';

  /** Messages between a player and the site's team, oldest first. */
  let {
    messages,
    team,
    player,
    viewer,
  }: { messages: Message[]; team: string; player: string; viewer: 'team' | 'player' } = $props();
</script>

<ol>
  {#each messages as { id, fromTeam, text, createdAt } (id)}
    <li class:mine={fromTeam === (viewer === 'team')}>
      <p class="muted">{fromTeam ? team : player} · {new Date(createdAt).toLocaleString()}</p>
      <p class="text">{text}</p>
    </li>
  {/each}
</ol>

<style>
  ol {
    display: grid;
    gap: 0.75rem;
    margin: 0 0 1rem;
    padding: 0;
    list-style: none;
  }

  li {
    justify-self: start;
    max-width: 85%;
    padding: 0.6rem 0.8rem;
    border-radius: var(--radius);
    background: var(--raised);
  }

  .mine {
    justify-self: end;
    border: 1px solid var(--accent);
  }

  p {
    margin: 0;
  }

  .muted {
    font-size: 0.8rem;
  }

  .text {
    margin-top: 0.25rem;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
</style>
