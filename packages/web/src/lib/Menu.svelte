<script lang="ts">
  import { afterNavigate } from '$app/navigation';
  import type { Snippet } from 'svelte';

  /** A drop-down menu in the header. Clicking elsewhere, Escape and any navigation close it. */
  let {
    label,
    current = false,
    children,
  }: { label: string; current?: boolean; children: Snippet } = $props();

  let open = $state(false);
  let menu: HTMLDetailsElement;
  afterNavigate(() => (open = false));
</script>

<svelte:window
  onclick={(event) => {
    if (!menu.contains(event.target as Node)) open = false;
  }}
  onkeydown={(event) => {
    if (event.key === 'Escape') open = false;
  }}
/>

<details bind:this={menu} bind:open>
  <summary class:current>{label}</summary>
  <div>{@render children()}</div>
</details>

<style>
  details {
    position: relative;
  }

  summary {
    display: flex;
    gap: 0.35rem;
    align-items: center;
    color: var(--muted);
    list-style: none;
    cursor: pointer;
  }

  summary::-webkit-details-marker {
    display: none;
  }

  summary::after {
    width: 0.4rem;
    height: 0.4rem;
    border: solid currentColor;
    border-width: 0 2px 2px 0;
    content: '';
    transform: translateY(-0.1rem) rotate(45deg);
  }

  summary:hover,
  summary.current,
  [open] summary {
    color: var(--text);
  }

  summary.current {
    font-weight: 600;
  }

  div {
    position: absolute;
    top: calc(100% + 0.6rem);
    right: 0;
    z-index: 30;
    display: grid;
    min-width: 11rem;
    padding: 0.4rem;
    border: var(--border-width) solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
    box-shadow: var(--shadow);
  }

  div > :global(*) {
    padding: 0.5rem 0.7rem;
    border-radius: 8px;
    text-align: left;
  }

  div > :global(*:hover) {
    background: var(--raised);
  }
</style>
