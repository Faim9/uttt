<script lang="ts">
  import { i18n, t } from '#lib/i18n.svelte.ts';
  import { freshNews, SOCIALS } from '#lib/news.ts';

  const news = freshNews();

  const day = (date: string) =>
    new Date(date).toLocaleDateString(i18n.language, {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    });
</script>

<section class="card">
  {#if news.length > 0}
    <h2>{t('news.title')}</h2>
    <ul>
      {#each news as { date, text, href } (text)}
        <li><a {href}><time datetime={date}>{day(date)}</time> {t(text)}</a></li>
      {/each}
    </ul>
  {/if}
  <p class="muted">
    {t('news.follow')}
    {#each SOCIALS as { name, href }, i (name)}
      {i > 0 ? ' · ' : ''}<a class="social" {href} rel="me">{name}</a>
    {/each}
  </p>
</section>

<style>
  .card {
    display: grid;
    gap: 0.6rem;
  }

  h2,
  p {
    margin: 0;
    font-size: 0.85rem;
  }

  ul {
    display: grid;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  a:not(.social) {
    color: inherit;
    text-decoration: none;
  }

  a:not(.social):hover {
    text-decoration: underline;
  }

  time {
    margin-right: 0.25rem;
    color: var(--accent);
    font-weight: 600;
  }
</style>
