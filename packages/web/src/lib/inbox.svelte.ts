import type { Message } from '@uttt/core';
import { api } from './session.svelte.ts';

/** Your conversation with the site's team, oldest first; empty for guests. */
export const inbox = $state<{ messages: Message[] }>({ messages: [] });

export async function loadInbox(): Promise<void> {
  inbox.messages = await api<Message[]>('GET', '/api/messages');
}

export const unread = () =>
  inbox.messages.filter(({ fromTeam, readAt }) => fromTeam && !readAt).length;
