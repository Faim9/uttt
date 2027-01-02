import { expect, test } from 'vitest';
import { isNameAllowed } from './names.ts';

test.each([
  ...['TicTacHoe', 'Ignazio', 'therapist', 'Schwarzenegger', 'NigeriaFan', 'Scunthorpe', 'raccoon'],
  ...['badminton', 'Supporter', 'uttt_fan', 'UTTTBot', 'Faim9', 'pogpy1582', 'x-o-x'],
])('%s is allowed', (name) => expect(isNameAllowed(name)).toBe(true));

test.each([
  ...['hitler88', 'H1tl3r', 'x_hit_ler_x', 'hiiitler', 'NaziBoy', 'n4zi', 'nazis'],
  ...[
    'admin',
    'Admin1',
    'UTTT_support',
    'utttadmin',
    'SiteModerator',
    'uttt',
    'UTTT99',
    'Anonymous',
  ],
])('%s is refused', (name) => expect(isNameAllowed(name)).toBe(false));
