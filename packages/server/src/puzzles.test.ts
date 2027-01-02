import { puzzleStart } from '@uttt/core';
import { expect, test } from 'vitest';
import { judge } from './puzzles.ts';
import PUZZLES from './puzzles.json' with { type: 'json' };

test("every puzzle's own line solves it", () => {
  const rejected = PUZZLES.filter((puzzle) => !judge(puzzle, puzzleStart(puzzle).line));
  expect(rejected).toEqual([]);
});
