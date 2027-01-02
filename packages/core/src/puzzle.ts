/**
 * Puzzles: positions where the side to move can force a game win in a few of their moves, and exactly one
 * move does it fastest at every step against the best defense. Wins are checked exhaustively, never
 * estimated. Solving accepts slower wins too (see `stillWins`): players aren't told how many moves it takes.
 */

import { formatMove, formatPosition, parseMove, parsePosition } from './notation.ts';
import { legalMoves, play, type Position } from './rules.ts';

export interface Puzzle {
  /** The start, as a UTN position string; the side to move is the solver. */
  position: string;
  /** The solution in UTN: the solver's moves, with the opponent's best defense in between. */
  line: string[];
  /** How many moves the solver needs to win. */
  winIn: number;
}

const MAX_WIN_IN = 4;
/** How many moves slower than a puzzle's own line a win may be and still solve it. */
export const PUZZLE_SLACK = 2;
/**
 * The exhaustive check grows exponentially with depth and with open positions. Past this many positions, a
 * candidate is skipped: puzzles are only ever accepted after a complete check.
 */
const NODE_BUDGET = 300_000;
/** Checking a player's move gets more, so a winning move isn't called wrong: about 0.3 s at most. */
const MOVE_BUDGET = 2_000_000;

class TooDeep extends Error {}

/** Counts positions searched, giving up past the budget. */
class Budget {
  private left: number;

  constructor(nodes: number) {
    this.left = nodes;
  }

  spend(): void {
    if (--this.left < 0) throw new TooDeep();
  }
}

/** Whether `move` lets the side to move win within `n` of their own moves, against any defense. */
export function forcesWin(
  position: Position,
  move: number,
  n: number,
  budget = new Budget(Infinity),
): boolean {
  budget.spend();
  const after = play(position, move);
  if (after.outcome !== null) return after.outcome === position.turn;
  if (n === 1) return false;
  return legalMoves(after).every((reply) => {
    const next = play(after, reply);
    if (next.outcome !== null) return next.outcome === position.turn;
    return legalMoves(next).some((again) => forcesWin(next, again, n - 1, budget));
  });
}

/** The moves that force a win in the fewest moves (up to `most`), and how many moves that takes. */
function fastestWins(position: Position, most: number, budget: Budget) {
  for (let n = 1; n <= most; n++) {
    const moves = legalMoves(position).filter((move) => forcesWin(position, move, n, budget));
    if (moves.length > 0) return { moves, winIn: n };
  }
  return null;
}

/**
 * The solution from `position` if the fastest win takes exactly `winIn` moves and is unique: its first
 * move, then a defense that keeps the rest of the win just as long and just as unique, and so on.
 */
function solution(position: Position, winIn: number, budget: Budget): number[] | null {
  const wins = fastestWins(position, winIn, budget);
  if (wins?.winIn !== winIn || wins.moves.length !== 1) return null;
  const [move] = wins.moves;
  const after = play(position, move);
  if (after.outcome !== null) return [move];
  for (const reply of legalMoves(after)) {
    const next = play(after, reply);
    if (next.outcome !== null) continue;
    const rest = solution(next, winIn - 1, budget);
    if (rest) return [move, reply, ...rest];
  }
  return null;
}

/** The puzzle starting at `position`, or null if it has no unique forced win within reach. */
export function puzzleAt(position: Position, nodes = NODE_BUDGET): Puzzle | null {
  const budget = new Budget(nodes);
  try {
    const fastest = fastestWins(position, MAX_WIN_IN, budget);
    const line = fastest && solution(position, fastest.winIn, budget);
    if (!fastest || !line) return null;
    return { position: formatPosition(position), line: line.map(formatMove), winIn: fastest.winIn };
  } catch (error) {
    if (error instanceof TooDeep) return null;
    throw error;
  }
}

/** Plays a puzzle's line from its start, for checking and for showing it. */
export function puzzleStart(puzzle: Puzzle): { position: Position; line: number[] } {
  return { position: parsePosition(puzzle.position), line: puzzle.line.map(parseMove) };
}

/**
 * Whether `move` keeps a forced win for the side to move within `n` of their own moves: true or false, or
 * null when the search is too big to tell (rare in puzzles; it counts as not solving).
 */
export function stillWins(position: Position, move: number, n: number): boolean | null {
  try {
    return forcesWin(position, move, n, new Budget(MOVE_BUDGET));
  } catch (error) {
    if (error instanceof TooDeep) return null;
    throw error;
  }
}

/**
 * The defense that holds out longest against a forced win within `n` moves: the reply after which the
 * win takes the most moves. Used once a solver leaves the puzzle's own line by another winning move.
 */
export function bestDefense(position: Position, n: number): number {
  const budget = new Budget(NODE_BUDGET);
  const replies = legalMoves(position);
  let best = { reply: replies[0], winIn: 0 };
  try {
    for (const reply of replies) {
      const next = play(position, reply);
      if (next.outcome !== null) continue;
      const winIn = fastestWins(next, n, budget)?.winIn ?? Infinity;
      if (winIn > best.winIn) best = { reply, winIn };
    }
  } catch (error) {
    if (!(error instanceof TooDeep)) throw error;
  }
  return best.reply;
}
