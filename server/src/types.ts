import type { GameEvent, MatchState, Move, Side } from '../../src/core/types';
import type { EMOTES } from './config';

export type Seat = 0 | 1; // 0 = creator, 1 = joiner
export type Phase = 'lobby' | 'planning' | 'over';
export type EmoteId = (typeof EMOTES)[number];

/** One resolved turn as the clients need it for the reveal. */
export interface TurnLog {
  n: number; // index in match.history (0-based, per game)
  round: number;
  turn: number; // turn within the round (1-based)
  moves: [Move, Move]; // by side
  hash: string; // state hash after the turn (match.history[n].hash)
  events: GameEvent[];
  auto: [boolean, boolean]; // by side: true if the move was taken at the close (draft or repeat), not committed
}

export interface Result {
  winner: Side | null; // null only if both abandoned at once
  reason: 'partida' | 'abandono';
  abandoned: Side[]; // sides that abandoned (empty for a normal end)
}

export interface Emote { seq: number; side: Side; seat: Seat; id: EmoteId; at: number }

/** Everything about a room. Stored as one item; the server keeps nothing in memory. */
export interface Room {
  code: string;
  v: number; // optimistic-concurrency version
  created: number;
  updated: number;
  ttl: number; // epoch seconds (DynamoDB TTL)
  tokens: [string, string | null]; // SHA-256 of each seat's secret token
  game: number; // 0 for the first match, +1 per rematch; side of a seat = (seat + game) % 2
  seed: number;
  match: MatchState;
  phase: Phase;
  planStart: number; // when the clients should open planning (after the reveal)
  deadline: number; // end of the 12 s; the close is claimed after deadline + GRACE_MS
  drafts: [Move | null, Move | null]; // by side, hidden
  commits: [Move | null, Move | null]; // by side, hidden
  touched: [boolean, boolean]; // by side: drafted or committed this turn
  idle: [number, number]; // by side: consecutive turns with no interaction
  log: TurnLog[]; // resolved turns of the current game
  result: Result | null;
  rematch: [boolean, boolean]; // by seat
  emotes: Emote[];
  emoteSeq: number;
  lastEmote: [number, number]; // by seat
}
