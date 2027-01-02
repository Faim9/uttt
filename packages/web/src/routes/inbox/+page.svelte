<script lang="ts">
  import Conversation from '#lib/Conversation.svelte';
  import { around, t } from '#lib/i18n.svelte.ts';
  import { inbox, loadInbox, unread } from '#lib/inbox.svelte.ts';
  import { api, session } from '#lib/session.svelte.ts';

  let text = $state('');
  let error = $state('');

  // Messages count as read once they're on this page, also ones that arrive while it's open.
  $effect(() => {
    if (unread() > 0) api('POST', '/api/messages/read').then(loadInbox, () => {});
  });

  async function reply(event: SubmitEvent) {
    event.preventDefault();
    error = '';
    try {
      await api('POST', '/api/messages', { text });
      text = '';
      await loadInbox();
    } catch (e) {
      error = (e as Error).message;
    }
  }
</script>

<h1>{t('inbox.title')}</h1>

<section class="card">
  {#if !session.ready}
    <p class="muted">{t('common.loading')}</p>
  {:else if !session.user}
    {@const [before, after] = around('inbox.signIn', 'link')}
    <p>{before}<a href="/login">{t('nav.signIn')}</a>{after}</p>
  {:else if inbox.messages.length === 0}
    {@const [before, after] = around('inbox.empty', 'link')}
    <p>{before}<a href="/feedback">{t('feedback.title')}</a>{after}</p>
  {:else}
    <Conversation
      messages={inbox.messages}
      team={t('inbox.team')}
      player={session.user.username}
      viewer="player"
    />
    <form onsubmit={reply}>
      <textarea
        bind:value={text}
        rows="4"
        maxlength="2000"
        required
        aria-label={t('inbox.reply')}
        placeholder={t('inbox.reply')}></textarea>
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <button class="button primary">{t('feedback.send')}</button>
    </form>
  {/if}
</section>

<style>
  h1 {
    margin-top: 0;
  }

  section {
    max-width: 40rem;
  }

  section > p {
    margin: 0;
  }

  form {
    display: grid;
    gap: 0.75rem;
    justify-items: start;
  }

  textarea {
    width: 100%;
    padding: 0.45rem 0.6rem;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--bg);
    resize: vertical;
  }

  form p {
    margin: 0;
  }
</style>
