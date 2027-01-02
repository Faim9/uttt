import { legalMoves, parseMove, replay, type ServerMessage } from '@uttt/core';
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import type { WebSocket } from 'ws';
import { buildApp } from './app.ts';
import { houseBot } from './house-bot.ts';
import { Store } from './store.ts';
import { codeAt, currentStep } from './two-factor.ts';

type App = Awaited<ReturnType<typeof buildApp>>;
const HEADERS = { host: 'uttt.test', origin: 'https://uttt.test' };
const apps: App[] = [];
const PASSWORD = 'correct horse battery';
/** The offline stand-in for Have I Been Pwned treats exactly this password as breached. */
const BREACHED = 'password123';
/** The offline stand-in for Turnstile rejects exactly this token. */
const BOT = 'bot';

/** Emails the apps under test "sent". */
const mailbox: { to: string; subject: string; text: string }[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  mailbox.length = 0;
});

/** The token from the latest emailed link to `path` sent to `to`. */
function emailedToken(to: string, path: string): string {
  const email = mailbox.findLast((message) => message.to === to && message.text.includes(path));
  const token = email?.text.match(/token=([\w-]+)/)?.[1];
  if (!token) throw new Error(`No ${path} email for ${to}`);
  return token;
}

async function newApp(store = new Store(':memory:')) {
  const app = await buildApp({
    store,
    publicUrl: 'https://uttt.test',
    isBreached: async (password) => password === BREACHED,
    isHuman: async (captcha) => captcha !== BOT,
    sendMail: async (message) => void mailbox.push(message),
    adminEmails: ['boss@example.com'],
  });
  apps.push(app);
  return app;
}

/** A browser-like visitor: keeps cookies and sends a same-origin Origin header. */
async function visitor(app: App) {
  let cookie = '';
  const request = async (method: 'GET' | 'POST', url: string, payload?: object) => {
    const response = await app.inject({
      method,
      url,
      payload,
      headers: { ...HEADERS, cookie },
    });
    for (const { name, value } of response.cookies) {
      cookie = [
        ...cookie.split('; ').filter((c) => c && !c.startsWith(`${name}=`)),
        `${name}=${value}`,
      ].join('; ');
    }
    return response;
  };
  await request('GET', '/api/me');

  const connect = async () => {
    // The injected request has no real socket, so give it the remote address rate limiting keys on.
    const socket = await app.injectWS('/ws', {
      headers: { ...HEADERS, cookie },
      socket: { remoteAddress: '127.0.0.1' },
    } as object);
    return messages(socket);
  };
  return { request, connect };
}

/** Wraps a socket with `next(type)`, which resolves with the next message of that type. */
function messages(socket: WebSocket) {
  const queue: ServerMessage[] = [];
  const waiting: (() => void)[] = [];
  socket.on('message', (data) => {
    queue.push(JSON.parse(String(data)));
    waiting.splice(0).forEach((wake) => wake());
  });
  async function next<T extends ServerMessage['type']>(type: T) {
    for (;;) {
      const index = queue.findIndex((message) => message.type === type);
      if (index >= 0) return queue.splice(index, 1)[0] as Extract<ServerMessage, { type: T }>;
      await new Promise<void>((resolve) => waiting.push(resolve));
    }
  }
  const send = (message: object) => socket.send(JSON.stringify(message));
  return { next, send, socket };
}

/** Signs up a new user and, unless told otherwise, follows the emailed verification link. */
async function signedUp(app: App, username: string, { verify = true } = {}) {
  const user = await visitor(app);
  const email = `${username}@example.com`;
  const response = await user.request('POST', '/api/signup', {
    username,
    email,
    password: PASSWORD,
  });
  expect(response.statusCode).toBe(200);
  if (verify) {
    const token = emailedToken(email, '/verify-email');
    expect((await user.request('POST', '/api/verify-email', { token })).statusCode).toBe(200);
  }
  return user;
}

/** Two clients seek the same pool; returns them as X and O of the started game. */
async function pair(a: Awaited<ReturnType<typeof visitor>>, b: typeof a, rated = false) {
  const [first, second] = [await a.connect(), await b.connect()];
  first.send({ type: 'seek', timeControl: '3+2', rated });
  second.send({ type: 'seek', timeControl: '3+2', rated });
  const { gameId } = await first.next('gameStarted');
  expect((await second.next('gameStarted')).gameId).toBe(gameId);
  first.send({ type: 'watch', gameId });
  second.send({ type: 'watch', gameId });
  const [firstState, secondState] = [await first.next('game'), await second.next('game')];
  const x = firstState.you === 'x' ? first : second;
  const o = x === first ? second : first;
  expect([firstState.you, secondState.you].sort()).toEqual(['o', 'x']);
  return { gameId, x, o };
}

test('sign up, sign in, and sign out', async () => {
  const app = await newApp();
  const alice = await signedUp(app, 'alice');
  expect((await alice.request('GET', '/api/me')).json()).toEqual({
    user: { id: 1, username: 'alice', emailVerified: true, bot: false },
  });

  const taken = await (
    await visitor(app)
  ).request('POST', '/api/signup', {
    username: 'ALICE',
    email: 'other@example.com',
    password: 'another password',
  });
  expect(taken.statusCode).toBe(409);

  const weak = await (
    await visitor(app)
  ).request('POST', '/api/signup', {
    username: 'bob',
    email: 'bob@example.com',
    password: 'short',
  });
  expect(weak.statusCode).toBe(400);
  expect(weak.json().error).toMatch('at least 8');

  const bot = await (
    await visitor(app)
  ).request('POST', '/api/signup', {
    username: 'bot',
    email: 'bot@example.com',
    password: 'a fine password',
    captcha: BOT,
  });
  expect(bot.statusCode).toBe(400);
  expect(bot.json().error).toMatch("confirm you're a person");

  await alice.request('POST', '/api/logout');
  expect((await alice.request('GET', '/api/me')).json()).toEqual({ user: null });

  const wrong = await alice.request('POST', '/api/login', { login: 'alice', password: 'nope' });
  expect(wrong.statusCode).toBe(401);
  const right = await alice.request('POST', '/api/login', {
    login: 'alice@example.com',
    password: PASSWORD,
  });
  expect(right.json()).toEqual({
    user: { id: 1, username: 'alice', emailVerified: true, bot: false },
  });
});

test('rejects cross-origin requests and WebSocket handshakes', async () => {
  const app = await newApp();
  const evil = { origin: 'https://evil.example' };
  const post = await app.inject({ method: 'POST', url: '/api/logout', headers: evil });
  expect(post.statusCode).toBe(403);
  const noOrigin = await app.inject({ method: 'POST', url: '/api/logout' });
  expect(noOrigin.statusCode).toBe(403);
  await expect(app.injectWS('/ws', { headers: evil })).rejects.toThrow();
});

test('guests are paired, play moves, and the result reaches both players', async () => {
  const app = await newApp();
  const { gameId, x, o } = await pair(await visitor(app), await visitor(app));

  x.send({ type: 'move', gameId, move: parseMove('5-5') });
  expect((await o.next('game')).game.moves).toEqual([parseMove('5-5')]);
  await x.next('game');

  o.send({ type: 'move', gameId, move: parseMove('1-1') });
  expect((await o.next('error')).message).toBe('Illegal move');
  x.send({ type: 'move', gameId, move: parseMove('5-1') });
  expect((await x.next('error')).message).toBe('Not your turn');

  o.send({ type: 'resign', gameId });
  const { game } = await x.next('game');
  expect(game).toMatchObject({ termination: 'resign', outcome: 'x' });
});

test('rated games need accounts and update both ratings', async () => {
  const app = await newApp();
  const guest = await (await visitor(app)).connect();
  guest.send({ type: 'seek', timeControl: '3+2', rated: true });
  expect((await guest.next('error')).message).toBe('Sign in to play rated games');

  const alice = await signedUp(app, 'alice');
  const { gameId, x, o } = await pair(alice, await signedUp(app, 'bob'), true);
  x.send({ type: 'move', gameId, move: parseMove('5-5') });
  await Promise.all([x.next('game'), o.next('game')]);
  o.send({ type: 'abort', gameId });
  expect((await x.next('game')).game.termination).toBe('abort');

  const rematch = await pair(alice, await signedUp(app, 'carol'), true);
  rematch.x.send({ type: 'resign', gameId: rematch.gameId });
  const { game } = await rematch.o.next('game');
  expect(game.players.x.ratingDiff).toBeLessThan(0);
  expect(game.players.o.ratingDiff).toBe(-(game.players.x.ratingDiff ?? 0));

  const profile = (await alice.request('GET', '/api/users/ALICE')).json();
  expect(profile.ratings.blitz.games).toBe(1);
  // Aborted games aren't listed.
  expect((await alice.request('GET', '/api/users/alice/games')).json().total).toBe(1);
});

test('game history filters by category, rating, result and opponent, a page at a time', async () => {
  const store = new Store(':memory:');
  const app = await newApp(store);
  const alice = await signedUp(app, 'alice');
  const [bob, carol] = [await signedUp(app, 'bob'), await signedUp(app, 'carol')];
  // Alice challenges as X each time; she resigns the first two and her opponent resigns the last.
  const games = [
    { opponent: bob, rated: true, quitter: 'alice' },
    { opponent: carol, rated: false, quitter: 'alice' },
    { opponent: bob, rated: false, quitter: 'opponent' },
  ];
  for (const { opponent, rated, quitter } of games) {
    const [creator, accepter] = [await alice.connect(), await opponent.connect()];
    creator.send({ type: 'createChallenge', timeControl: '3+2', rated, color: 'x' });
    accepter.send({ type: 'acceptChallenge', id: (await creator.next('challengeCreated')).id });
    const { gameId } = await creator.next('gameStarted');
    const resigning = quitter === 'alice' ? creator : accepter;
    resigning.send({ type: 'watch', gameId });
    await resigning.next('game');
    resigning.send({ type: 'resign', gameId });
    await resigning.next('game');
  }
  const history = async (query = '') =>
    (await alice.request('GET', `/api/users/alice/games${query}`)).json();
  expect((await history()).total).toBe(3);
  expect((await history('?opponent=CAROL')).total).toBe(1);
  expect((await history('?rated=true')).total).toBe(1);
  expect((await history('?category=blitz')).total).toBe(3);
  expect((await history('?category=bullet')).total).toBe(0);
  expect((await history('?result=win')).total).toBe(1);
  expect((await history('?result=loss')).total).toBe(2);
  expect((await history('?result=loss&opponent=bob')).total).toBe(1);
  expect((await history('?result=draw')).total).toBe(0);
  expect((await alice.request('GET', '/api/users/alice/games?result=maybe')).statusCode).toBe(400);

  // Pages follow each other, newest first.
  const aliceId = (await alice.request('GET', '/api/me')).json().user.id;
  const first = store.playerGames(aliceId, {}, 2);
  expect(first.games).toHaveLength(2);
  const rest = store.playerGames(aliceId, { before: new Date(first.next ?? 0) }, 2);
  expect(rest.games).toHaveLength(1);
  expect(rest.next).toBeNull();
  const ids = [...first.games, ...rest.games].map((game) => game.id);
  expect(new Set(ids).size).toBe(3);
});

test('challenge links start a game with the chosen colors', async () => {
  const app = await newApp();
  const creator = await (await visitor(app)).connect();
  creator.send({ type: 'createChallenge', timeControl: '5+3', rated: false, color: 'o' });
  const { id } = await creator.next('challengeCreated');

  const guest = await visitor(app);
  const info = (await guest.request('GET', `/api/challenges/${id}`)).json();
  expect(info).toEqual({ username: null, timeControl: '5+3', rated: false, color: 'o' });

  const accepter = await guest.connect();
  accepter.send({ type: 'acceptChallenge', id });
  const { gameId } = await creator.next('gameStarted');
  creator.send({ type: 'watch', gameId });
  expect((await creator.next('game')).you).toBe('o');
  expect((await guest.request('GET', `/api/challenges/${id}`)).statusCode).toBe(404);
});

test('games in progress survive a server restart', async () => {
  const store = new Store(':memory:');
  const app = await newApp(store);
  const a = await visitor(app);
  const { gameId, x, o } = await pair(a, await visitor(app));
  x.send({ type: 'move', gameId, move: parseMove('5-5') });
  await o.next('game');

  const restarted = await newApp(store);
  const watcher = await (await visitor(restarted)).connect();
  watcher.send({ type: 'watch', gameId });
  const { game, you } = await watcher.next('game');
  expect(game.moves).toEqual([parseMove('5-5')]);
  expect(game.termination).toBeNull();
  expect(you).toBeNull();
});

test('challenges take any time control within the limits', async () => {
  const app = await newApp();
  const creator = await (await visitor(app)).connect();
  creator.send({ type: 'createChallenge', timeControl: '61+0', rated: false, color: 'x' });
  expect((await creator.next('error')).message).toBe('Invalid message');
  creator.send({ type: 'createChallenge', timeControl: '7+4', rated: false, color: 'x' });
  const { id } = await creator.next('challengeCreated');

  const accepter = await (await visitor(app)).connect();
  accepter.send({ type: 'acceptChallenge', id });
  const { gameId } = await creator.next('gameStarted');
  creator.send({ type: 'watch', gameId });
  const { game } = await creator.next('game');
  expect(game.timeControl).toBe('7+4');
  expect(game.clocks.x).toBe(7 * 60_000);
});

test('live games are listed for spectators, strongest first, until they end', async () => {
  const app = await newApp();
  const guests = await pair(await visitor(app), await visitor(app));
  const rated = await pair(await signedUp(app, 'alice'), await signedUp(app, 'bob'), true);
  const spectator = await visitor(app);

  const live = (await spectator.request('GET', '/api/games/live')).json();
  expect(live.map((game: { id: string }) => game.id)).toEqual([rated.gameId, guests.gameId]);

  guests.x.send({ type: 'resign', gameId: guests.gameId });
  await guests.x.next('game');
  expect((await spectator.request('GET', '/api/games/live')).json()).toHaveLength(1);
});

test('after a game, both players agreeing to a rematch starts one with colors swapped', async () => {
  const app = await newApp();
  const [alice, bob] = [await visitor(app), await visitor(app)];
  const { gameId, x, o } = await pair(alice, bob);
  x.send({ type: 'resign', gameId });
  await Promise.all([x.next('game'), o.next('game')]);

  const stranger = await (await visitor(app)).connect();
  stranger.send({ type: 'rematch', gameId });
  expect((await stranger.next('error')).message).toBe('You did not play this game');

  // Both players hear about every offer, their own included.
  x.send({ type: 'rematch', gameId });
  expect(await o.next('rematch')).toEqual({ type: 'rematch', gameId, by: 'x' });
  expect((await x.next('rematch')).by).toBe('x');
  o.send({ type: 'cancelRematch', gameId });
  expect((await x.next('rematch')).by).toBeNull();
  expect((await o.next('rematch')).by).toBeNull();

  x.send({ type: 'rematch', gameId });
  await o.next('rematch');
  o.send({ type: 'rematch', gameId });
  const { gameId: next } = await x.next('gameStarted');
  expect((await o.next('gameStarted')).gameId).toBe(next);
  x.send({ type: 'watch', gameId: next });
  expect((await x.next('game')).you).toBe('o');
});

test('the lobby counts players in games and waiting in each pool, and features a game', async () => {
  const app = await newApp();
  const spectator = await visitor(app);
  const lobby = async () => (await spectator.request('GET', '/api/lobby')).json();
  expect((await lobby()).featured).toBeNull();

  const { gameId, x } = await pair(await visitor(app), await visitor(app));
  const waiting = await (await visitor(app)).connect();
  waiting.send({ type: 'seek', timeControl: '5+3', rated: false });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(await lobby()).toMatchObject({
    playing: 2,
    seeking: { '5+3': 1 },
    featured: { live: true, game: { id: gameId } },
  });

  // Games can be fetched by id, with each move's time left.
  x.send({ type: 'move', gameId, move: parseMove('5-5') });
  await x.next('game');
  expect((await spectator.request('GET', `/api/games/${gameId}`)).json()).toMatchObject({
    moves: [parseMove('5-5')],
    clockHistory: [180_000],
  });
  expect((await spectator.request('GET', '/api/games/nonexist')).statusCode).toBe(404);

  // Once it's over, the last game played stands in.
  x.send({ type: 'resign', gameId });
  await x.next('game');
  expect((await lobby()).featured).toMatchObject({
    live: false,
    game: { id: gameId, termination: 'resign' },
  });
});

test('a cancelled challenge can no longer be accepted', async () => {
  const app = await newApp();
  const creator = await (await visitor(app)).connect();
  creator.send({ type: 'createChallenge', timeControl: '3+2', rated: false, color: 'random' });
  const { id } = await creator.next('challengeCreated');
  creator.send({ type: 'cancelChallenge' });

  const accepter = await (await visitor(app)).connect();
  accepter.send({ type: 'acceptChallenge', id });
  expect((await accepter.next('error')).message).toMatch('expired or was cancelled');
});

test('breached passwords are refused', async () => {
  const app = await newApp();
  const response = await (
    await visitor(app)
  ).request('POST', '/api/signup', {
    username: 'dave',
    email: 'dave@example.com',
    password: BREACHED,
  });
  expect(response.statusCode).toBe(400);
  expect(response.json().error).toMatch('data breach');
});

test('account settings need a session', async () => {
  const app = await newApp();
  expect((await (await visitor(app)).request('GET', '/api/account')).statusCode).toBe(401);
});

test('signing out other devices ends their sessions and live connections', async () => {
  const app = await newApp();
  const laptop = await signedUp(app, 'alice');
  const phone = await visitor(app);
  await phone.request('POST', '/api/login', { login: 'alice', password: PASSWORD });
  const phoneSocket = await phone.connect();

  const { sessions } = (await laptop.request('GET', '/api/account')).json();
  expect(sessions).toHaveLength(2);
  expect(sessions.filter((s: { current: boolean }) => s.current)).toHaveLength(1);

  const closed = new Promise((resolve) => phoneSocket.socket.on('close', resolve));
  const after = (await laptop.request('POST', '/api/account/sessions/revoke-others')).json();
  expect(after.sessions).toHaveLength(1);
  await closed;
  expect((await phone.request('GET', '/api/me')).json().user).toBeNull();
  expect((await laptop.request('GET', '/api/me')).json().user.username).toBe('alice');
});

test('changing the password needs the current one and signs out other devices', async () => {
  const app = await newApp();
  const laptop = await signedUp(app, 'alice');
  const phone = await visitor(app);
  await phone.request('POST', '/api/login', { login: 'alice', password: PASSWORD });

  const change = (current: string, password: string) =>
    laptop.request('POST', '/api/account/password', { current, password });
  expect((await change('wrong password', 'a new password')).statusCode).toBe(403);
  expect((await change(PASSWORD, BREACHED)).statusCode).toBe(400);
  expect((await change(PASSWORD, 'a new password')).statusCode).toBe(200);

  expect((await phone.request('GET', '/api/me')).json().user).toBeNull();
  const login = await phone.request('POST', '/api/login', {
    login: 'alice',
    password: 'a new password',
  });
  expect(login.statusCode).toBe(200);
});

test('rated play needs a verified email; verification links work once', async () => {
  const app = await newApp();
  const alice = await signedUp(app, 'alice', { verify: false });
  const socket = await alice.connect();
  socket.send({ type: 'seek', timeControl: '3+2', rated: true });
  expect((await socket.next('error')).message).toBe('Verify your email to play rated games');

  const token = emailedToken('alice@example.com', '/verify-email');
  expect((await alice.request('POST', '/api/verify-email', { token })).statusCode).toBe(200);
  expect((await alice.request('POST', '/api/verify-email', { token })).statusCode).toBe(400);
  expect((await alice.request('GET', '/api/me')).json().user.emailVerified).toBe(true);
});

test('a password reset link sets a new password and signs out every device', async () => {
  const app = await newApp();
  const alice = await signedUp(app, 'alice');
  const stranger = await visitor(app);

  const ask = (email: string) => stranger.request('POST', '/api/password-reset/request', { email });
  expect((await ask('nobody@example.com')).json()).toEqual({ ok: true });
  expect(mailbox.some((message) => message.to === 'nobody@example.com')).toBe(false);
  await ask('alice@example.com');
  const token = emailedToken('alice@example.com', '/reset-password');

  const reset = (password: string) =>
    stranger.request('POST', '/api/password-reset', { token, password });
  expect((await reset(BREACHED)).statusCode).toBe(400);
  expect((await reset('a brand new password')).statusCode).toBe(200);
  expect((await reset('another password')).statusCode).toBe(400);

  expect((await alice.request('GET', '/api/me')).json().user).toBeNull();
  const login = await stranger.request('POST', '/api/login', {
    login: 'alice',
    password: 'a brand new password',
  });
  expect(login.statusCode).toBe(200);
});

test('two-factor authentication: setup, login with a code or a recovery code, and disabling', async () => {
  const app = await newApp();
  const alice = await signedUp(app, 'alice');
  const { secret, uri } = (await alice.request('POST', '/api/account/2fa/setup')).json();
  expect(uri).toContain(`secret=${secret}`);

  // Captured once, so the codes stay right even if a 30 s step boundary passes mid-test.
  const step = currentStep();
  const enable = (code: string) =>
    alice.request('POST', '/api/account/2fa/enable', { secret, code });
  expect((await enable(codeAt(secret, step + 5))).statusCode).toBe(400);
  const enabled = (await enable(codeAt(secret, step))).json();
  expect(enabled.twoFactor).toBe(true);
  expect(enabled.recoveryCodes).toHaveLength(10);

  const phone = await visitor(app);
  const login = (code?: string) =>
    phone.request('POST', '/api/login', { login: 'alice', password: PASSWORD, code });
  expect((await login()).json()).toMatchObject({ twoFactor: true });
  expect((await login('000000')).statusCode).toBe(401);
  // The setup code's step is used up; the next step's code (allowed for clock drift) works once.
  expect((await login(codeAt(secret, step))).statusCode).toBe(401);
  expect((await login(codeAt(secret, step + 1))).statusCode).toBe(200);
  expect((await login(codeAt(secret, step + 1))).statusCode).toBe(401);

  const [recovery] = enabled.recoveryCodes;
  expect((await login(recovery.toUpperCase())).statusCode).toBe(200);
  expect((await login(recovery)).statusCode).toBe(401);

  const disable = (password: string) =>
    alice.request('POST', '/api/account/2fa/disable', { password });
  expect((await disable('wrong password')).statusCode).toBe(403);
  expect((await disable(PASSWORD)).json().twoFactor).toBe(false);
  expect((await login()).statusCode).toBe(200);
});

test('after five wrong two-factor codes, even a right one is refused for a while', async () => {
  const app = await newApp();
  const alice = await signedUp(app, 'alice');
  const { secret } = (await alice.request('POST', '/api/account/2fa/setup')).json();
  const step = currentStep();
  await alice.request('POST', '/api/account/2fa/enable', { secret, code: codeAt(secret, step) });

  const login = (code: string) =>
    alice.request('POST', '/api/login', { login: 'alice', password: PASSWORD, code });
  for (let i = 0; i < 5; i++) expect((await login('000000')).statusCode).toBe(401);
  const locked = await login(codeAt(secret, step + 1));
  expect(locked.statusCode).toBe(429);
  expect(locked.json().error).toMatch('Too many wrong codes');
});

test('emails of one kind go to a user at most once a minute', async () => {
  const app = await newApp();
  const alice = await signedUp(app, 'alice', { verify: false });
  await alice.request('POST', '/api/account/verify-email');
  const stranger = await visitor(app);
  const ask = () =>
    stranger.request('POST', '/api/password-reset/request', { email: 'alice@example.com' });
  await ask();
  await ask();
  expect(mailbox.map((message) => message.subject)).toEqual([
    'Confirm your email',
    'Reset your password',
  ]);
});

test('one address can hold at most 50 live connections', async () => {
  const app = await newApp();
  const guest = await visitor(app);
  await Promise.all(Array.from({ length: 50 }, () => guest.connect()));
  const { socket } = await guest.connect();
  const code = await new Promise((resolve) => socket.on('close', resolve));
  expect(code).toBe(1008);
});

/** Signs up `boss@example.com` (an admin by email) and turns on the two-factor admins need. */
async function admin(app: App) {
  const user = await signedUp(app, 'boss');
  const { secret } = (await user.request('POST', '/api/account/2fa/setup')).json();
  await user.request('POST', '/api/account/2fa/enable', {
    secret,
    code: codeAt(secret, currentStep()),
  });
  return user;
}

test('players with a confirmed email send feedback; admins read it and mark it done', async () => {
  const app = await newApp();
  const send = (user: Awaited<ReturnType<typeof visitor>>, text: string) =>
    user.request('POST', '/api/feedback', { kind: 'bug', text });
  expect((await send(await visitor(app), 'Hi')).statusCode).toBe(401);
  const carol = await signedUp(app, 'carol', { verify: false });
  expect((await send(carol, 'Hi')).json().error).toBe('Confirm your email to send feedback');
  const alice = await signedUp(app, 'alice');
  expect((await send(alice, '   ')).statusCode).toBe(400);
  expect((await send(alice, 'The clock froze on my phone')).statusCode).toBe(200);
  expect((await alice.request('GET', '/api/feedback')).json()).toMatchObject([
    { kind: 'bug', text: 'The clock froze on my phone', doneAt: null },
  ]);

  expect((await alice.request('GET', '/api/admin/feedback')).statusCode).toBe(403);
  const boss = await admin(app);
  const [open] = (await boss.request('GET', '/api/admin/feedback')).json();
  expect(open).toMatchObject({ username: 'alice', text: 'The clock froze on my phone' });
  expect((await boss.request('POST', `/api/admin/feedback/${open.id}/done`)).statusCode).toBe(200);
  expect((await boss.request('GET', '/api/admin/feedback')).json()).toEqual([]);
  expect((await alice.request('GET', '/api/feedback')).json()[0].doneAt).not.toBeNull();
});

test('admins write to a player, who hears at once and can answer', async () => {
  const app = await newApp();
  const boss = await admin(app);
  const alice = await signedUp(app, 'alice');
  const bob = await signedUp(app, 'bob');
  const thread = async (user: typeof alice) => (await user.request('GET', '/api/messages')).json();
  const write = (user: typeof alice, text: string) =>
    user.request('POST', '/api/messages', { text });
  const unread = async () => (await boss.request('GET', '/api/admin/messages')).json();
  expect((await (await visitor(app)).request('GET', '/api/messages')).statusCode).toBe(401);
  // Only admins start a conversation.
  expect((await write(alice, 'Hello?')).statusCode).toBe(403);
  const toAlice = '/api/admin/users/alice/message';
  expect((await bob.request('POST', toAlice, { text: 'Hi' })).statusCode).toBe(403);

  const socket = await alice.connect();
  const text = 'A puzzle was judged wrong, so here are your points back.';
  expect((await boss.request('POST', toAlice, { text: ' ' })).statusCode).toBe(400);
  expect((await boss.request('POST', toAlice, { text })).statusCode).toBe(200);
  await socket.next('newMessage');
  expect(await thread(alice)).toMatchObject([{ fromTeam: true, text, readAt: null }]);
  expect(await thread(bob)).toEqual([]);
  await alice.request('POST', '/api/messages/read');
  expect((await thread(alice))[0].readAt).not.toBeNull();

  expect((await write(alice, 'Thanks!')).statusCode).toBe(200);
  expect(await unread()).toMatchObject([{ username: 'alice', text: 'Thanks!' }]);
  const shown = (await boss.request('GET', '/api/admin/users/alice')).json().messages;
  expect(shown.map((message: { fromTeam: boolean }) => message.fromTeam)).toEqual([true, false]);
  await boss.request('POST', '/api/admin/users/alice/messages/read');
  expect(await unread()).toEqual([]);

  // The log says who wrote to whom, not what: it outlives the account.
  const [entry] = (await boss.request('GET', '/api/admin/log')).json();
  expect(entry).toMatchObject({ action: 'message', target: 'alice', details: '' });
  const data = (await alice.request('GET', '/api/account/export')).json();
  expect(data.messages).toHaveLength(2);
});

test('offensive and official-looking names are refused at sign-up', async () => {
  const user = await visitor(await newApp());
  const response = await user.request('POST', '/api/signup', {
    username: 'UTTT_admin',
    email: 'a@example.com',
    password: PASSWORD,
  });
  expect(response.statusCode).toBe(400);
  expect(response.json().error).toBe('That username is not allowed');
});

test('players can report players; only admins with two-factor see reports', async () => {
  const app = await newApp();
  const alice = await signedUp(app, 'alice');
  await signedUp(app, 'mallory');
  const report = { username: 'mallory', reason: 'abuse', details: 'Insults in every game' };
  expect((await (await visitor(app)).request('POST', '/api/reports', report)).statusCode).toBe(401);
  expect((await alice.request('POST', '/api/reports', report)).statusCode).toBe(200);
  const email = mailbox.find(({ to }) => to === 'boss@example.com');
  expect(email?.subject).toBe('Player reported: mallory');
  expect(email?.text).toContain('https://uttt.test/admin');
  expect(email?.text).not.toContain(report.details);

  expect((await alice.request('GET', '/api/admin/reports')).statusCode).toBe(403);
  const notYet = await signedUp(app, 'boss');
  expect((await notYet.request('GET', '/api/account')).json().admin).toBe(false);
  expect((await notYet.request('GET', '/api/admin/reports')).statusCode).toBe(403);
});

test('admins close, reopen, rename, and reset players, and every action is logged', async () => {
  const app = await newApp();
  const boss = await admin(app);
  expect((await boss.request('GET', '/api/account')).json().admin).toBe(true);
  const mallory = await signedUp(app, 'mallory');
  await mallory.request('POST', '/api/reports', {
    username: 'boss',
    reason: 'other',
    details: 'Just testing',
  });
  const [{ id }] = (await boss.request('GET', '/api/admin/reports')).json();

  const close = await boss.request('POST', '/api/admin/users/mallory/close', { reason: 'Abuse' });
  expect(close.statusCode).toBe(200);
  expect((await mallory.request('GET', '/api/me')).json().user).toBeNull();
  const login = await mallory.request('POST', '/api/login', {
    login: 'mallory',
    password: PASSWORD,
  });
  expect(login.statusCode).toBe(403);
  expect((await boss.request('GET', '/api/users/mallory')).json().closed).toBe(true);

  await boss.request('POST', '/api/admin/users/mallory/reopen');
  const again = await mallory.request('POST', '/api/login', {
    login: 'mallory',
    password: PASSWORD,
  });
  expect(again.statusCode).toBe(200);

  const rename = (username: string) =>
    boss.request('POST', '/api/admin/users/mallory/rename', { username });
  expect((await rename('boss')).statusCode).toBe(409);
  expect((await rename('friendly')).statusCode).toBe(200);
  expect((await boss.request('GET', '/api/users/friendly')).statusCode).toBe(200);
  await boss.request('POST', '/api/admin/users/friendly/reset-ratings');
  await boss.request('POST', `/api/admin/reports/${id}/resolve`);
  expect((await boss.request('GET', '/api/admin/reports')).json()).toEqual([]);

  const log = (await boss.request('GET', '/api/admin/log')).json();
  expect(log.map((entry: { action: string }) => entry.action)).toEqual([
    'resolve report',
    'reset ratings',
    'rename',
    'reopen account',
    'close account',
  ]);
});

test('following shows who is online and what they are playing', async () => {
  const app = await newApp();
  const [alice, bob, carol] = [
    await signedUp(app, 'alice'),
    await signedUp(app, 'bob'),
    await signedUp(app, 'carol'),
  ];
  expect((await alice.request('POST', '/api/users/alice/follow')).statusCode).toBe(400);
  await alice.request('POST', '/api/users/bob/follow');
  await alice.request('POST', '/api/users/carol/follow');
  expect((await carol.request('GET', '/api/users/bob')).json()).toMatchObject({
    followers: 1,
    following: false,
  });
  expect((await alice.request('GET', '/api/users/bob')).json().following).toBe(true);

  const { gameId } = await pair(bob, await visitor(app));
  expect((await alice.request('GET', '/api/following')).json()).toEqual([
    { username: 'bob', online: true, gameId },
    { username: 'carol', online: false, gameId: null },
  ]);
  await alice.request('POST', '/api/users/carol/unfollow');
  expect((await alice.request('GET', '/api/following')).json()).toHaveLength(1);
});

test('the community page lists accounts, newest first, with who is online', async () => {
  const app = await newApp();
  await signedUp(app, 'alice');
  const bob = await signedUp(app, 'Bob');
  await newBot(app, 'robo');
  const list = async (query = '') =>
    (await app.inject({ method: 'GET', url: `/api/players${query}` })).json();

  const { players, next } = await list();
  expect(players.map((player: { username: string }) => player.username)).toEqual([
    'robo',
    'Bob',
    'alice',
  ]);
  expect(next).toBeNull();
  // Exactly these fields: nothing private, like the email address.
  expect(players[2]).toEqual({
    username: 'alice',
    bot: false,
    createdAt: expect.any(String),
    games: 0,
    online: false,
    gameId: null,
  });
  expect((await list('?online=true')).players).toEqual([]);

  const { gameId } = await pair(bob, await visitor(app));
  expect((await list('?online=true')).players).toMatchObject([
    { username: 'Bob', games: 1, online: true, gameId },
  ]);
  expect((await list('?search=OB')).players).toHaveLength(2);
  expect((await list('?search=%25')).players).toEqual([]);
});

test('blocked players are never paired, and blocking ends follows', async () => {
  const app = await newApp();
  const [alice, bob] = [await signedUp(app, 'alice'), await signedUp(app, 'bob')];
  await bob.request('POST', '/api/users/alice/follow');
  await alice.request('POST', '/api/users/bob/block');
  expect((await bob.request('GET', '/api/following')).json()).toEqual([]);
  expect((await alice.request('GET', '/api/users/bob')).json().blocked).toBe(true);

  // Seeking the same pool, they wait; a third player gets paired instead.
  const [a, b] = [await alice.connect(), await bob.connect()];
  a.send({ type: 'seek', timeControl: '3+2', rated: false });
  b.send({ type: 'seek', timeControl: '3+2', rated: false });
  const carol = await (await visitor(app)).connect();
  carol.send({ type: 'seek', timeControl: '3+2', rated: false });
  const { gameId } = await carol.next('gameStarted');
  const paired = await Promise.race([a.next('gameStarted'), b.next('gameStarted')]);
  expect(paired.gameId).toBe(gameId);

  b.send({ type: 'cancelSeek' });
  b.send({ type: 'createChallenge', timeControl: '5+3', rated: false, color: 'x' });
  const { id } = await b.next('challengeCreated');
  const blocked = await alice.connect();
  blocked.send({ type: 'acceptChallenge', id });
  expect((await blocked.next('error')).message).toBe("You can't play this player");
});

test('rated games build a rating history, which a ratings reset clears', async () => {
  const app = await newApp();
  const boss = await admin(app);
  const [alice, bob] = [await signedUp(app, 'alice'), await signedUp(app, 'bob')];
  const { gameId, x } = await pair(alice, bob, true);
  x.send({ type: 'move', gameId, move: parseMove('5-5') });
  await x.next('game');
  x.send({ type: 'resign', gameId });
  await x.next('game');

  const { history } = (await bob.request('GET', '/api/users/alice')).json();
  expect(history.blitz).toHaveLength(1);
  expect(history.bullet).toEqual([]);
  await boss.request('POST', '/api/admin/users/alice/reset-ratings');
  expect((await bob.request('GET', '/api/users/alice')).json().history.blitz).toEqual([]);
});

test('arena tournaments pair the players who are ready, and score their games', async () => {
  const app = await newApp();
  const boss = await admin(app);
  const tournament = { name: 'Launch Arena', timeControl: '3+2', rated: false, minutes: 30 };
  const now = { ...tournament, startsAt: new Date().toISOString(), official: true };
  expect(
    (await (await signedUp(app, 'carol')).request('POST', '/api/tournaments', now)).statusCode,
  ).toBe(403);
  const { id } = (await boss.request('POST', '/api/tournaments', now)).json();
  const later = { ...tournament, startsAt: new Date(Date.now() + 3_600_000).toISOString() };
  const upcoming = (await boss.request('POST', '/api/tournaments', later)).json();

  const guest = await (await visitor(app)).connect();
  guest.send({ type: 'arena', tournamentId: id, ready: true });
  expect((await guest.next('error')).message).toBe('Sign in to play in tournaments');

  const [alice, bob] = [await signedUp(app, 'alice'), await signedUp(app, 'bob')];
  const [a, b] = [await alice.connect(), await bob.connect()];
  a.send({ type: 'arena', tournamentId: id, ready: true });
  b.send({ type: 'arena', tournamentId: id, ready: true });
  const { gameId } = await a.next('gameStarted'); // paired on the next pairing wave
  expect((await b.next('gameStarted')).gameId).toBe(gameId);
  a.send({ type: 'watch', gameId });
  const { game } = await a.next('game');
  expect(game.tournamentId).toBe(id);
  a.send({ type: 'resign', gameId });
  await a.next('game');

  const standings = (await alice.request('GET', `/api/tournaments/${id}`)).json().standings;
  expect(standings).toEqual([
    { username: 'bob', score: 2, games: 1, playing: null },
    { username: 'alice', score: 0, games: 1, playing: null },
  ]);

  const cancel = (tid: string) => boss.request('POST', `/api/tournaments/${tid}/cancel`);
  expect((await cancel(id)).statusCode).toBe(400);
  expect((await cancel(upcoming.id)).statusCode).toBe(200);
  const list = (await alice.request('GET', '/api/tournaments')).json();
  expect(list.current.map((t: { id: string }) => t.id)).toEqual([id]);
  expect(list.current[0]).toMatchObject({ official: true, creator: 'boss' });
});

test('finished tournaments are listed while recent, played in and not hidden by an admin', async () => {
  const store = new Store(':memory:');
  const app = await newApp(store);
  const boss = await admin(app);
  const alice = await signedUp(app, 'alice');
  await signedUp(app, 'bob');
  const ids = ['alice', 'bob'].flatMap((name) => store.userByName(name)?.id ?? []);
  const finished = (id: string, daysAgo: number, joined: number[]) => {
    const endsAt = new Date(Date.now() - daysAgo * 86_400_000);
    const startsAt = new Date(endsAt.getTime() - 3_600_000);
    store.createTournament({ id, name: id, timeControl: '3+2', rated: true, startsAt, endsAt });
    joined.forEach((user) => store.joinTournament(id, user));
  };
  finished('recent01', 1, ids);
  finished('empty001', 2, ids.slice(1));
  finished('old00001', 31, ids);

  const list = async (path: string) =>
    (await boss.request('GET', path)).json().finished.map((t: { id: string }) => t.id);
  expect(await list('/api/tournaments')).toEqual(['recent01']);
  expect(await list('/api/admin/tournaments')).toEqual(['recent01', 'empty001', 'old00001']);

  const hide = (by: typeof boss, hidden: boolean) =>
    by.request('POST', '/api/admin/tournaments/recent01/hide', { hidden });
  expect((await hide(alice, true)).statusCode).toBe(403);
  await hide(boss, true);
  expect(await list('/api/tournaments')).toEqual([]);
  expect((await boss.request('GET', '/api/tournaments/recent01')).statusCode).toBe(200);
  await hide(boss, false);
  expect(await list('/api/tournaments')).toEqual(['recent01']);
});

test('players with a confirmed email schedule a few tournaments of their own', async () => {
  const app = await newApp();
  const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
  const arena = { name: 'Friday Blitz', timeControl: '3+0', rated: true, minutes: 60 };
  const create = (user: Awaited<ReturnType<typeof visitor>>, startsAt: string) =>
    user.request('POST', '/api/tournaments', { ...arena, startsAt });

  expect((await create(await visitor(app), inHours(1))).statusCode).toBe(401);
  const unconfirmed = await signedUp(app, 'carol', { verify: false });
  expect((await create(unconfirmed, inHours(1))).json().error).toBe(
    'Confirm your email to create tournaments',
  );
  const alice = await signedUp(app, 'alice');
  expect((await create(alice, inHours(-1))).statusCode).toBe(400);
  expect((await create(alice, inHours(24 * 8))).statusCode).toBe(400);
  const { id } = (await create(alice, inHours(1))).json();
  expect((await create(alice, inHours(2))).statusCode).toBe(200);
  expect((await create(alice, inHours(3))).json().error).toBe(
    'You already have two tournaments coming up',
  );

  const shown = (await alice.request('GET', `/api/tournaments/${id}`)).json();
  expect(shown).toMatchObject({ creator: 'alice', official: false, canCancel: true });
  expect(shown).not.toHaveProperty('createdBy');
  const bob = await signedUp(app, 'bob');
  expect((await bob.request('GET', `/api/tournaments/${id}`)).json().canCancel).toBe(false);
  expect((await bob.request('POST', `/api/tournaments/${id}/cancel`)).statusCode).toBe(403);
  expect((await alice.request('POST', `/api/tournaments/${id}/cancel`)).statusCode).toBe(200);
  expect((await create(alice, inHours(3))).statusCode).toBe(200);
});

test('puzzles are rated on the first try, judged by the moves played', async () => {
  const app = await newApp();
  const guest = await visitor(app);
  const shown = (await guest.request('GET', '/api/puzzles/next')).json();
  expect(shown.line.length).toBe(shown.winIn * 2 - 1);
  expect(shown.you).toBeNull();
  expect((await guest.request('GET', '/api/puzzles/daily')).json().daily).toBe(true);
  expect((await guest.request('GET', '/api/puzzles/999999')).statusCode).toBe(404);
  const solve = (user: typeof guest, puzzle: typeof shown, moves: string[]) =>
    user.request('POST', `/api/puzzles/${puzzle.id}/attempt`, { moves });
  expect((await solve(guest, shown, [])).statusCode).toBe(401);

  const alice = await signedUp(app, 'alice');
  // A new player starts on puzzles rated like them.
  const first = (await alice.request('GET', '/api/puzzles/next')).json();
  expect(first.you).toEqual({ rating: 1500, provisional: true, rated: true });
  expect(Math.abs(first.rating - 1500)).toBeLessThan(100);
  // A try sends every move played, both sides.
  const solution = first.line;
  const solved = (await solve(alice, first, solution)).json();
  expect(solved).toMatchObject({ solved: true, puzzle: { plays: 1, you: { rated: false } } });
  expect(solved.change).toBeGreaterThan(0);
  expect(solved.puzzle.rating).toBeLessThan(first.rating);
  // Only the first try counts.
  expect((await solve(alice, first, solution)).json()).toMatchObject({
    solved: true,
    change: null,
  });
  // Stopping short of the win doesn't solve it.
  expect((await solve(alice, first, solution.slice(0, -1))).json().solved).toBe(false);

  const second = (await alice.request('GET', '/api/puzzles/next')).json();
  expect(second.id).not.toBe(first.id);
  const wrong = second.line[0] === '1-1' ? '1-2' : '1-1';
  const failed = (await solve(alice, second, [wrong])).json();
  expect(failed.solved).toBe(false);
  expect(failed.change).toBeLessThan(0);

  const profile = (await alice.request('GET', '/api/users/alice')).json();
  expect(profile.ratings.puzzle.games).toBe(2);
  expect(profile.history.puzzle).toHaveLength(2);
});

test('shared links get previews: a title, a description and a board image', async () => {
  const webRoot = mkdtempSync(join(tmpdir(), 'uttt-web-'));
  writeFileSync(
    join(webRoot, '200.html'),
    '<html><head><title>UTTT</title><meta name="description" content="Play" /></head></html>',
  );
  const app = await buildApp({
    store: new Store(':memory:'),
    webRoot,
    publicUrl: 'https://uttt.test',
  });
  apps.push(app);
  const page = async (url: string) => (await app.inject({ url, headers: HEADERS })).body;

  const puzzle = await page('/puzzles?id=1');
  expect(puzzle).toContain('<title>Puzzle #1 · UTTT</title>');
  expect(puzzle).toMatch(/to play and win\. Can you find it\?/);
  const image = puzzle.match(/property="og:image" content="([^"]+)"/)?.[1] ?? '';
  expect(image).toMatch(/^https:\/\/uttt\.test\/api\/preview\.png\?position=/);

  const png = await app.inject({ url: image.replaceAll('&#38;', '&'), headers: HEADERS });
  expect(png.headers['content-type']).toBe('image/png');
  expect(png.rawPayload.subarray(1, 4).toString()).toBe('PNG');
  const bad = await app.inject({ url: '/api/preview.png?position=nonsense', headers: HEADERS });
  expect(bad.statusCode).toBe(400);

  // Unknown or malformed links fall back to the site's own preview, escaped.
  expect(await page('/game/nonexist')).toContain('<title>UTTT · Ultimate Tic-Tac-Toe</title>');
  expect(await page('/analysis?moves=9-9+bad')).toContain('og:title" content="UTTT · Ultimate');
  expect(await page('/@%3Cscript%3E')).not.toContain('<script>');
});

test('search engines find the pages there are, and get a 404 for the rest', async () => {
  const webRoot = mkdtempSync(join(tmpdir(), 'uttt-web-'));
  writeFileSync(join(webRoot, '200.html'), '<html><head><title>UTTT</title></head></html>');
  const app = await buildApp({
    store: new Store(':memory:'),
    webRoot,
    publicUrl: 'https://uttt.test',
  });
  apps.push(app);
  await signedUp(app, 'alice', { verify: false });
  const get = (url: string) => app.inject({ url, headers: HEADERS });

  expect((await get('/robots.txt')).body).toContain('Sitemap: https://uttt.test/sitemap.xml');
  const sitemap = (await get('/sitemap.xml')).body;
  const listed = [...sitemap.matchAll(/<loc>([^<]+)/g)].map(([, url]) => url);
  expect(listed).toContain('https://uttt.test/learn');
  const titles = new Set<string | undefined>();
  for (const url of listed) {
    const response = await get(new URL(url).pathname);
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain(`<link rel="canonical" href="${url}" />`);
    titles.add(response.body.match(/<title>([^<]*)/)?.[1]);
  }
  expect(titles.size).toBe(listed.length);

  // Every page of the web app is known to the server, so none is a 404 by mistake.
  const routes = readdirSync(join(import.meta.dirname, '../../web/src/routes'), {
    withFileTypes: true,
  });
  for (const { name } of routes.filter(
    (entry) => entry.isDirectory() && !entry.name.includes('['),
  )) {
    if (['game', 'challenge'].includes(name)) continue; // Only with an id.
    expect([name, (await get(`/${name}`)).statusCode]).toEqual([name, 200]);
  }
  expect((await get('/@alice')).statusCode).toBe(200);
  expect((await get('/learn/?ref=x')).body).toContain(
    'rel="canonical" href="https://uttt.test/learn"',
  );
  expect((await get('/puzzles?id=1&x=2')).body).toContain('href="https://uttt.test/puzzles?id=1"');
  for (const url of [
    '/old.html',
    '/learn/more',
    '/@nobody',
    '/game/nonexist',
    '/puzzles?id=99999',
  ]) {
    const response = await get(url);
    expect([url, response.statusCode]).toEqual([url, 404]);
    expect(response.body).not.toContain('canonical');
  }
});

test('correspondence games wait for an opponent, and email whoever is away when it is their move', async () => {
  const app = await newApp();
  const alice = await signedUp(app, 'alice');
  const bob = await signedUp(app, 'bob');
  const turnEmails = () => mailbox.filter((email) => email.subject.startsWith('Your move'));
  const open = (user: typeof alice, body: object) =>
    user.request('POST', '/api/correspondence', {
      timeControl: '3d',
      rated: true,
      color: 'x',
      listed: true,
      ...body,
    });

  const { id } = (await open(alice, {})).json();
  const guest = await visitor(app);
  expect((await guest.request('GET', '/api/correspondence')).json().open).toEqual([
    { id, username: 'alice', rating: 1500, provisional: true, timeControl: '3d', rated: true },
  ]);
  expect((await guest.request('GET', `/api/challenges/${id}`)).json()).toMatchObject({
    username: 'alice',
    timeControl: '3d',
  });
  // Live challenges can't use days.
  const live = await bob.connect();
  live.send({ type: 'createChallenge', timeControl: '3d', rated: false, color: 'random' });
  expect((await live.next('error')).message).toBe('Invalid message');

  // Bob accepts while Alice is away: she gets an email, since she plays first.
  live.send({ type: 'acceptChallenge', id });
  const { gameId } = await live.next('gameStarted');
  expect(turnEmails()).toMatchObject([
    { to: 'alice@example.com', subject: 'Your move against bob' },
  ]);
  expect(turnEmails()[0].text).toContain(`/game/${gameId}`);
  const games = (await alice.request('GET', '/api/correspondence')).json();
  expect(games.mine).toEqual([]);
  expect(games.games).toMatchObject([{ id: gameId, opponent: 'bob', yourTurn: true }]);
  // Correspondence games aren't live play.
  expect((await guest.request('GET', '/api/lobby')).json().playing).toBe(0);
  expect((await guest.request('GET', '/api/games/live')).json()).toEqual([]);

  // Bob is online when Alice moves, so no email.
  const aliceSocket = await alice.connect();
  aliceSocket.send({ type: 'watch', gameId });
  await aliceSocket.next('game');
  aliceSocket.send({ type: 'move', gameId, move: parseMove('5-5') });
  await aliceSocket.next('game');
  expect(turnEmails()).toHaveLength(1);

  // Players can turn these emails off.
  const carol = await signedUp(app, 'carol');
  await carol.request('POST', '/api/account/turn-emails', { on: false });
  live.send({ type: 'acceptChallenge', id: (await open(carol, {})).json().id });
  await live.next('gameStarted');
  expect(turnEmails()).toHaveLength(1);

  // Open games: at most five, and only their owner cancels them.
  const ids = [];
  for (let i = 0; i < 5; i++) ids.push((await open(alice, { listed: false })).json().id);
  expect((await open(alice, {})).statusCode).toBe(409);
  expect((await bob.request('POST', `/api/correspondence/${ids[0]}/cancel`)).statusCode).toBe(404);
  expect((await alice.request('POST', `/api/correspondence/${ids[0]}/cancel`)).statusCode).toBe(
    200,
  );
  expect((await guest.request('GET', '/api/correspondence')).json().open).toEqual([]);
});

test("the site's own files are cached and never rate limited; the API is", async () => {
  const webRoot = mkdtempSync(join(tmpdir(), 'uttt-web-'));
  writeFileSync(join(webRoot, '200.html'), '<html><head><title>UTTT</title></head></html>');
  mkdirSync(join(webRoot, '_app/immutable'), { recursive: true });
  writeFileSync(join(webRoot, '_app/immutable/app.abc123.js'), 'export {};');
  const app = await buildApp({
    store: new Store(':memory:'),
    webRoot,
    publicUrl: 'https://uttt.test',
  });
  apps.push(app);
  const get = (url: string) => app.inject({ url, headers: HEADERS });

  for (let i = 0; i < 300; i++) await get('/_app/immutable/app.abc123.js');
  const file = await get('/_app/immutable/app.abc123.js');
  expect(file.statusCode).toBe(200);
  expect(file.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  for (let i = 0; i < 300; i++) await get('/api/health');
  expect((await get('/api/health')).statusCode).toBe(429);
});

/** Connects a program with a bot's API token, as docs/bot-api.md describes: no cookies, no Origin. */
async function botSocket(app: App, token: string) {
  // Listens from the start: the server may send something the moment a bot connects.
  let listened: ReturnType<typeof messages> | undefined;
  await app.injectWS(
    '/ws',
    {
      headers: { host: 'uttt.test', authorization: `Bearer ${token}` },
      socket: { remoteAddress: '127.0.0.1' },
    } as object,
    { onInit: (socket) => (listened = messages(socket)) },
  );
  if (!listened) throw new Error('The socket never opened');
  return listened;
}

/** Signs up a player and turns them into a bot with an API token. */
async function newBot(app: App, username: string) {
  const owner = await signedUp(app, username);
  await owner.request('POST', '/api/account/bot', { password: PASSWORD });
  const { token } = (await owner.request('POST', '/api/account/token')).json();
  return { owner, token: token as string };
}

test('bot accounts start fresh, get API tokens, and only meet bots in the pools', async () => {
  const app = await newApp();
  const alice = await signedUp(app, 'alice');
  const wrong = await alice.request('POST', '/api/account/bot', { password: 'wrong password' });
  expect(wrong.statusCode).toBe(403);
  expect((await alice.request('POST', '/api/account/token')).statusCode).toBe(403);
  const made = await alice.request('POST', '/api/account/bot', { password: PASSWORD });
  expect(made.json()).toMatchObject({ bot: true, apiToken: false });
  const { token } = (await alice.request('POST', '/api/account/token')).json();
  expect(token).toMatch(/^uttt_[\w-]{43}$/);

  // Only accounts without games can become bots.
  const bob = await signedUp(app, 'bob');
  await pair(bob, await visitor(app));
  const late = await bob.request('POST', '/api/account/bot', { password: PASSWORD });
  expect(late.json().error).toMatch('no games');

  // Bots never land in people's pools, and pair among themselves.
  const person = await (await visitor(app)).connect();
  const one = await botSocket(app, token);
  const { token: other } = await newBot(app, 'carol');
  const two = await botSocket(app, other);
  person.send({ type: 'seek', timeControl: '1+0', rated: false });
  one.send({ type: 'seek', timeControl: '1+0', rated: false });
  expect((await (await visitor(app)).request('GET', '/api/lobby')).json().seeking).toEqual({
    '1+0': 1,
  });
  two.send({ type: 'seek', timeControl: '1+0', rated: false });
  const { gameId } = await one.next('gameStarted');
  expect((await two.next('gameStarted')).gameId).toBe(gameId);
  one.send({ type: 'watch', gameId });
  const { game } = await one.next('game');
  expect([game.players.x.bot, game.players.o.bot]).toEqual([true, true]);

  // A wrong or revoked token is turned away.
  await alice.request('POST', '/api/account/token/revoke');
  const refused = await app.injectWS('/ws', {
    headers: { host: 'uttt.test', authorization: `Bearer ${token}` },
    socket: { remoteAddress: '127.0.0.1' },
  } as object);
  const reason = await new Promise((resolve) =>
    refused.on('close', (code, why) => resolve(`${code} ${why}`)),
  );
  expect(reason).toBe('1008 Invalid API token');
});

test('the house bot waits in every bot pool, plays, takes challenges, and bots resume games', async () => {
  const app = await newApp();
  const { token } = await newBot(app, 'house');
  const house = houseBot(
    () =>
      app.injectWS('/ws', {
        headers: { host: 'uttt.test', authorization: `Bearer ${token}` },
        socket: { remoteAddress: '127.0.0.1' },
      } as object),
    { thinkMs: 5, retryMs: 50 },
  );
  const { token: rivalToken } = await newBot(app, 'rival');
  const rival = await botSocket(app, rivalToken);
  rival.send({ type: 'seek', timeControl: '2+1', rated: true });
  const { gameId } = await rival.next('gameStarted');

  // A bot that connects again hears of the games it's still in.
  const again = await botSocket(app, rivalToken);
  expect((await again.next('gameStarted')).gameId).toBe(gameId);
  again.socket.close();

  // The house bot answers every move; the rival gives up after a few.
  rival.send({ type: 'watch', gameId });
  for (;;) {
    const { game, you } = await rival.next('game');
    if (game.termination) {
      const houseSide = game.players.x.username === 'house' ? 'x' : 'o';
      expect(game).toMatchObject({ rated: true, termination: 'resign', outcome: houseSide });
      break;
    }
    if (you !== 'xo'[game.moves.length % 2]) continue;
    if (game.moves.length >= 6) {
      rival.send({ type: 'resign', gameId });
    } else {
      const moves = legalMoves(replay(game.moves));
      rival.send({ type: 'move', gameId, move: moves[Math.floor(Math.random() * moves.length)] });
    }
  }

  const bob = await (await signedUp(app, 'bob')).connect();
  bob.send({
    type: 'challengeUser',
    username: 'house',
    timeControl: '5+3',
    rated: false,
    color: 'x',
  });
  const started = await bob.next('gameStarted');
  bob.send({ type: 'watch', gameId: started.gameId });
  bob.send({ type: 'move', gameId: started.gameId, move: parseMove('5-5') });
  for (;;) {
    const { game } = await bob.next('game');
    if (game.moves.length === 2) break;
  }
  house.stop();
});

test('people challenge bots directly, and those games are casual', async () => {
  const app = await newApp();
  const { token } = await newBot(app, 'robo');
  const bot = await botSocket(app, token);
  const bob = await signedUp(app, 'bob');
  const person = await bob.connect();
  expect((await bob.request('GET', '/api/bots')).json()).toMatchObject([
    { username: 'robo', playing: false },
  ]);
  expect((await bob.request('GET', '/api/users/robo')).json()).toMatchObject({
    bot: true,
    online: true,
  });

  const challenge = (rated: boolean) =>
    person.send({ type: 'challengeUser', username: 'robo', timeControl: '3+2', rated, color: 'x' });
  challenge(true);
  expect((await person.next('error')).message).toBe('Games between people and bots are casual');
  person.send({
    type: 'challengeUser',
    username: 'nobody',
    timeControl: '3+2',
    rated: false,
    color: 'x',
  });
  expect((await person.next('error')).message).toMatch("isn't online");

  // The bot hears about the challenge and declines it...
  challenge(false);
  const { challenge: first } = await bot.next('challenge');
  expect(first).toMatchObject({
    from: 'bob',
    bot: false,
    timeControl: '3+2',
    rated: false,
    color: 'x',
  });
  bot.send({ type: 'declineChallenge', id: first.id });
  expect((await person.next('challengeGone')).id).toBe(first.id);

  // ...then accepts the next one; nobody else may accept it.
  challenge(false);
  const { challenge: second } = await bot.next('challenge');
  const stranger = await (await visitor(app)).connect();
  stranger.send({ type: 'acceptChallenge', id: second.id });
  expect((await stranger.next('error')).message).toBe('This challenge is for another player');
  bot.send({ type: 'acceptChallenge', id: second.id });
  const { gameId } = await bot.next('gameStarted');
  expect((await person.next('gameStarted')).gameId).toBe(gameId);
  person.send({ type: 'watch', gameId });
  const { game, you } = await person.next('game');
  expect(you).toBe('x');
  expect(game).toMatchObject({ rated: false, players: { o: { username: 'robo', bot: true } } });
  expect((await bob.request('GET', '/api/bots')).json()[0].playing).toBe(true);
});

test('the health check reports a working database', async () => {
  const app = await newApp();
  expect((await app.inject({ method: 'GET', url: '/api/health' })).json()).toEqual({ ok: true });
});

test('users can download all their data', async () => {
  const app = await newApp();
  const alice = await signedUp(app, 'alice');
  const { gameId, x } = await pair(alice, await signedUp(app, 'bob'));
  x.send({ type: 'resign', gameId });
  await x.next('game');

  const response = await alice.request('GET', '/api/account/export');
  expect(response.headers['content-disposition']).toContain('uttt-alice.json');
  const data = response.json();
  expect(data.account).toMatchObject({ username: 'alice', email: 'alice@example.com' });
  expect(data.sessions).toHaveLength(1);
  expect(data.ratings.blitz.games).toBe(0); // casual game
  expect(data.puzzles).toEqual([]);
  expect(data.games).toHaveLength(1);
  expect(data.games[0]).toMatchObject({ termination: 'resign', moves: [] });
});

test('deleting an account removes it and anonymizes its games', async () => {
  const app = await newApp();
  const alice = await signedUp(app, 'alice');
  const bob = await signedUp(app, 'bob');
  const { gameId, x } = await pair(alice, bob);

  const remove = (password: string) => alice.request('POST', '/api/account/delete', { password });
  expect((await remove('wrong password')).statusCode).toBe(403);
  expect((await remove(PASSWORD)).json().error).toMatch('current game');

  x.send({ type: 'resign', gameId });
  await x.next('game');
  expect((await remove(PASSWORD)).json()).toEqual({ user: null });

  expect((await alice.request('GET', '/api/me')).json().user).toBeNull();
  expect((await bob.request('GET', '/api/users/alice')).statusCode).toBe(404);
  const [game] = (await bob.request('GET', '/api/users/bob/games')).json().games;
  const names = [game.players.x.username, game.players.o.username];
  expect(names.sort()).toEqual(['bob', null].sort());
  // The name is free again.
  await signedUp(app, 'alice');
});
