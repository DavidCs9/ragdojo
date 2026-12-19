// Room rules: pure functions that change a Room in place. No I/O, no clock:
// the caller passes `now` and persists the room with a conditional write.
import { currentMove, newMatch, resolveTurn, validMove } from '../../src/core/sim';
import type { Move, Side } from '../../src/core/types';
import {
  EMOTES, EMOTES_KEPT, EMOTE_GAP_MS, GRACE_MS, IDLE_TURNS_TO_ABANDON, PLAN_MS, REVEAL_MS, ROOM_TTL_MS, ROUND_END_MS, START_MS,
} from './config';
import type { EmoteId, Room, Seat, TurnLog } from './types';

export class HttpError extends Error {
  constructor(public status: number, public code: string) { super(code); }
}

export const sideOf = (room: Room, seat: Seat): Side => ((seat + room.game) % 2) as Side;
/** Index of the turn being planned (= resolved turns so far in this game). */
export const turnIndex = (room: Room): number => room.match.history.length;
export const closeAt = (room: Room): number => room.deadline + GRACE_MS;

/** Strict move check: 9 joint modes and two real booleans. Returns a clean copy. */
export function parseMove(x: unknown): Move {
  const m = x as Move;
  if (!validMove(m) || typeof m.grips[0] !== 'boolean' || typeof m.grips[1] !== 'boolean') throw new HttpError(400, 'invalid_move');
  return { joints: [...m.joints], grips: [m.grips[0], m.grips[1]] };
}

export function newRoom(code: string, tokenHash: string, seed: number, now: number): Room {
  return {
    code, v: 0, created: now, updated: now, ttl: ttlFor(now),
    tokens: [tokenHash, null], game: 0, seed, match: newMatch(seed), phase: 'lobby',
    planStart: 0, deadline: 0, drafts: [null, null], commits: [null, null], touched: [false, false], idle: [0, 0],
    log: [], result: null, rematch: [false, false], emotes: [], emoteSeq: 0, lastEmote: [0, 0],
  };
}

export const ttlFor = (now: number) => Math.ceil((now + ROOM_TTL_MS) / 1000);

export function join(room: Room, tokenHash: string, now: number): void {
  if (room.tokens[1] !== null) throw new HttpError(409, 'room_full');
  room.tokens[1] = tokenHash;
  startTurn(room, now + START_MS);
}

function startTurn(room: Room, planStart: number): void {
  room.phase = 'planning';
  room.planStart = planStart;
  room.deadline = planStart + PLAN_MS;
  room.drafts = [null, null];
  room.commits = [null, null];
  room.touched = [false, false];
}

/** Claims the close if the turn is overdue. Every request calls this first. */
export function closeIfDue(room: Room, now: number): boolean {
  if (room.phase !== 'planning' || now <= closeAt(room)) return false;
  closeTurn(room, now);
  return true;
}

function checkTurn(room: Room, turn: unknown): void {
  if (room.phase !== 'planning') throw new HttpError(409, room.phase === 'lobby' ? 'waiting_rival' : 'match_over');
  if (turn !== turnIndex(room)) throw new HttpError(409, 'turn_closed');
}

export function draft(room: Room, seat: Seat, turn: unknown, move: Move): void {
  checkTurn(room, turn);
  const side = sideOf(room, seat);
  if (room.commits[side]) throw new HttpError(409, 'already_committed');
  room.drafts[side] = move;
  room.touched[side] = true;
}

export function commit(room: Room, seat: Seat, turn: unknown, move: Move, now: number): void {
  checkTurn(room, turn);
  const side = sideOf(room, seat);
  const prev = room.commits[side];
  if (prev) {
    if (JSON.stringify(prev) === JSON.stringify(move)) return; // retried request
    throw new HttpError(409, 'already_committed');
  }
  room.commits[side] = move;
  room.touched[side] = true;
  if (room.commits[0] && room.commits[1]) closeTurn(room, now);
}

/** Closes the current turn exactly as the spec says; the conditional write makes it happen once. */
export function closeTurn(room: Room, now: number): void {
  const sides: Side[] = [0, 1];
  const moves = sides.map(s => room.commits[s] ?? room.drafts[s] ?? currentMove(room.match, s)) as [Move, Move];
  const auto = sides.map(s => !room.commits[s]) as [boolean, boolean];
  for (const s of sides) room.idle[s] = room.touched[s] ? 0 : room.idle[s] + 1;
  const abandoned = sides.filter(s => room.idle[s] >= IDLE_TURNS_TO_ABANDON);
  if (abandoned.length) {
    endGame(room, { winner: abandoned.length === 2 ? null : (1 - abandoned[0]) as Side, reason: 'abandono', abandoned });
    return;
  }
  const out = resolveTurn(room.match, moves);
  room.match = out.match;
  const n = out.match.history.length - 1;
  const rec = out.match.history[n];
  const log: TurnLog = { n, round: rec.round, turn: rec.turn, moves, hash: rec.hash, events: out.events, auto };
  room.log.push(log);
  if (out.match.winner !== null) {
    endGame(room, { winner: out.match.winner, reason: 'partida', abandoned: [] });
    return;
  }
  const roundEnded = out.events.some(e => e.t === 'round');
  startTurn(room, now + REVEAL_MS + (roundEnded ? ROUND_END_MS : 0));
}

function endGame(room: Room, result: Room['result']): void {
  room.phase = 'over';
  room.result = result;
  room.drafts = [null, null];
  room.commits = [null, null];
  room.touched = [false, false];
  room.rematch = [false, false];
}

export function rematch(room: Room, seat: Seat, seed: number, now: number): void {
  if (room.phase !== 'over') throw new HttpError(409, 'match_not_over');
  room.rematch[seat] = true;
  if (!room.rematch[0] || !room.rematch[1]) return;
  room.game++;
  room.seed = seed;
  room.match = newMatch(seed);
  room.log = [];
  room.result = null;
  room.idle = [0, 0];
  room.rematch = [false, false];
  startTurn(room, now + START_MS);
}

export function emote(room: Room, seat: Seat, id: unknown, now: number): void {
  if (!EMOTES.includes(id as EmoteId)) throw new HttpError(400, 'invalid_emote');
  if (room.tokens[1] === null) throw new HttpError(409, 'waiting_rival');
  if (now - room.lastEmote[seat] < EMOTE_GAP_MS) throw new HttpError(429, 'too_many_emotes');
  room.lastEmote[seat] = now;
  room.emotes.push({ seq: ++room.emoteSeq, side: sideOf(room, seat), seat, id: id as EmoteId, at: now });
  if (room.emotes.length > EMOTES_KEPT) room.emotes.splice(0, room.emotes.length - EMOTES_KEPT);
}

/** What one player may see. Never includes the rival's draft or commit. */
export function view(room: Room, seat: Seat, now: number, since?: number) {
  const side = sideOf(room, seat);
  const rival = (1 - side) as Side;
  const n = turnIndex(room);
  const from = since !== undefined && since >= 0 && since <= n ? since : 0;
  const resync = since === undefined || since !== n;
  return {
    code: room.code,
    v: room.v,
    now,
    game: room.game,
    seat,
    side,
    phase: room.phase,
    rulesVersion: room.match.version,
    rivalJoined: room.tokens[1] !== null,
    turn: room.phase === 'planning'
      ? {
        n,
        round: room.match.round,
        roundTurn: room.match.rs.turn,
        planStart: room.planStart,
        deadline: room.deadline,
        closeAt: closeAt(room),
        you: { draft: room.drafts[side], commit: room.commits[side] },
        rival: { committed: room.commits[rival] !== null },
      }
      : null,
    idle: room.idle,
    turns: room.log.slice(from),
    since: from,
    match: resync ? room.match : undefined,
    result: room.result,
    rematch: { you: room.rematch[seat], rival: room.rematch[(1 - seat) as Seat] },
    emotes: room.emotes,
  };
}
export type RoomView = ReturnType<typeof view>;
