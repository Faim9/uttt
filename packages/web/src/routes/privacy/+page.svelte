<script lang="ts">
  import { i18n, t } from '#lib/i18n.svelte.ts';
</script>

<article class="card document" lang="en">
  <h1>Privacy</h1>
  {#if i18n.language !== 'en'}<p class="muted" lang={i18n.language}>
      <em>{t('legal.english')}</em>
    </p>{/if}
  <p class="muted">Last updated January 2027.</p>

  <p>
    UTTT is a free, non-commercial site run by an individual (Faim9). We collect as little as we
    can, never sell data, and show no ads. There is no tracking and no analytics.
  </p>

  <h2>What we store</h2>
  <ul>
    <li>
      <strong>Your account:</strong> username, email address, a hashed password (we can't read it), and,
      if you turn it on, your two-factor secret and hashed recovery codes.
    </li>
    <li>
      <strong>Your games and ratings.</strong> These are public: anyone can see your profile, games, and
      ratings, as on any chess site. The Community page lists every player, with when they joined and
      whether they're online.
    </li>
    <li>
      <strong>Your signed-in devices:</strong> the browser and system name (e.g. "Firefox on Linux") and
      when each was last active, so you can sign them out in Settings.
    </li>
    <li>
      <strong>Feedback you send</strong> (bugs, ideas), with your username, so we can follow up.
    </li>
    <li>
      <strong>Messages between you and the site's team</strong>, which only you and the site's
      admins can read.
    </li>
    <li>
      <strong>Two cookies:</strong> one keeps you signed in, one lets guests reconnect to their games.
      Both are needed for the site to work, so we don't ask for consent. There are no other cookies.
    </li>
  </ul>
  <p>
    Your IP address is used briefly to limit abuse (like too many sign-in attempts) and is not
    stored. Without an account, we store nothing about you except games you play as a guest.
  </p>

  <h2>Who else handles it</h2>
  <ul>
    <li>
      The server is rented from <strong>netcup</strong> (Germany, EU) and run by Faim9; our data is stored
      there.
    </li>
    <li>
      <strong>Cloudflare</strong> delivers the site to your browser, checks that sign-ups come from people
      rather than bots (Turnstile), and stores our encrypted backups in the EU.
    </li>
    <li>
      <strong>Brevo</strong> (France, EU) sends our emails: confirming your address, resetting your password,
      telling you it's your move in a correspondence game while you're away (you can turn those off in
      Settings), and telling the site's admins that a player was reported.
    </li>
    <li>
      <strong>Have I Been Pwned</strong> tells us whether a new password appeared in a data breach. Only
      the first 5 characters of a fingerprint of the password are sent, never the password.
    </li>
  </ul>

  <h2>How long we keep it</h2>
  <p>
    Your account stays until you delete it. Deleting it removes your account, ratings, messages, and
    sessions right away; your games stay in your opponents' histories, and your feedback stays, both
    without your name. Backups keep a copy for up to 7 days, then it's gone for good.
  </p>

  <h2>Your rights</h2>
  <p>
    You can download all your data and delete your account at any time in
    <a href="/account">Settings</a>. For anything else, like correcting your data or asking
    questions, write to <a href="mailto:privacy@uttt.org">privacy@uttt.org</a>. You can also
    complain to your data protection authority.
  </p>
</article>
