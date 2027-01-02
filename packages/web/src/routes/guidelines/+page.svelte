<script lang="ts">
  import { around, t } from '#lib/i18n.svelte.ts';

  const RULES = ['fair', 'kind', 'names', 'bots', 'report'] as const;
  const [before, after] = $derived(around('guidelines.terms', 'terms'));
</script>

<article class="card document">
  <h1>{t('guidelines.title')}</h1>
  <p>{t('guidelines.intro')}</p>
  {#each RULES as rule (rule)}
    <h2>{t(`guidelines.${rule}.title`)}</h2>
    <p>{t(`guidelines.${rule}`)}</p>
  {/each}
  <p class="muted">{before}<a href="/terms">{t('auth.terms')}</a>{after}</p>
</article>
