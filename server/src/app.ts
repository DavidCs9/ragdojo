// HTTP API of online rooms. Stateless: every request reads the room, applies
// one change and writes it back with a conditional write on its version.
import { CODE_ALPHABET, CODE_LENGTH, MAX_BODY, MAX_RETRIES } from './config';
import {
  HttpError, closeAt, closeIfDue, closeTurn, commit, draft, emote, join, newRoom, parseMove, rematch, sideOf, ttlFor, turnIndex, view,
} from './rooms';
import type { CloseEvent, CloseScheduler } from './scheduler';
import type { RoomStore } from './store';
import type { Room, Seat } from './types';

export interface Deps {
  store: RoomStore;
  scheduler: CloseScheduler;
  now: () => number;
  /** Resolves once the physics engine is loaded. */
  ready: Promise<void>;
  randomBytes?: (n: number) => Uint8Array;
  log?: (msg: string, data?: unknown) => void;
}

/** The parts of an API Gateway HTTP API (payload v2) event the app uses. */
export interface HttpRequest {
  routeKey: string; // e.g. "POST /rooms/{code}/commit"
  pathParameters?: Record<string, string | undefined>;
  queryStringParameters?: Record<string, string | undefined>;
  headers?: Record<string, string | undefined>;
  body?: string;
  isBase64Encoded?: boolean;
}

export interface HttpResponse { statusCode: number; headers: Record<string, string>; body: string }

const HEADERS = { 'content-type': 'application/json', 'cache-control': 'no-store' };
const reply = (statusCode: number, body: unknown): HttpResponse => ({ statusCode, headers: HEADERS, body: JSON.stringify(body) });

export function createApp(deps: Deps) {
  const rand = deps.randomBytes ?? ((n: number) => crypto.getRandomValues(new Uint8Array(n)));
  const log = deps.log ?? (() => {});

  const newToken = () => base64url(rand(24));
  const newSeed = () => new DataView(rand(4).buffer).getUint32(0);
  const newCode = () => Array.from(rand(CODE_LENGTH), b => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');

  /** Turn-start bookkeeping after a successful write: schedule the backstop close. */
  async function afterWrite(before: { game: number; n: number; phase: string }, room: Room, targetArn?: string) {
    const n = turnIndex(room);
    if (room.phase !== 'planning') return;
    if (before.phase === 'planning' && before.game === room.game && before.n === n) return;
    try {
      await deps.scheduler.schedule({ code: room.code, created: room.created, game: room.game, n, at: closeAt(room), targetArn });
    } catch (e) {
      // Not fatal: any request after the deadline also claims the close.
      log('schedule_failed', { code: room.code, error: String(e) });
    }
  }

  /**
   * Read-modify-write with optimistic concurrency. `fn` changes the room in
   * place and may throw an HttpError; changes made before the throw (such as
   * claiming an overdue close) are still persisted.
   */
  async function mutate<T>(code: string, fn: (room: Room, now: number) => T, targetArn?: string): Promise<{ room: Room; now: number; value: T }> {
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      const now = deps.now();
      const room = await deps.store.get(code);
      if (!room || room.ttl * 1000 < now) throw new HttpError(404, 'room_not_found');
      const snapshot = JSON.stringify(room);
      const before = { game: room.game, n: turnIndex(room), phase: room.phase, v: room.v };
      let value: T | undefined;
      let error: unknown = null;
      try { value = fn(room, now); } catch (e) { if (!(e instanceof HttpError)) throw e; error = e; }
      if (JSON.stringify(room) === snapshot) {
        if (error) throw error;
        return { room, now, value: value as T };
      }
      room.v = before.v + 1;
      room.updated = now;
      room.ttl = ttlFor(now);
      if (await deps.store.put(room, before.v)) {
        await afterWrite(before, room, targetArn);
        if (error) throw error;
        return { room, now, value: value as T };
      }
      // Someone else wrote first: read again and re-apply on the new state.
    }
    throw new HttpError(503, 'busy');
  }

  /** Hash of the bearer token; the seat is looked up inside each attempt (one read per request). */
  async function tokenHash(req: HttpRequest): Promise<string> {
    const h = req.headers?.authorization ?? req.headers?.Authorization ?? '';
    const m = /^Bearer\s+([A-Za-z0-9_-]{16,128})$/.exec(h);
    if (!m) throw new HttpError(401, 'missing_token');
    return sha256(m[1]);
  }

  function parseBody(req: HttpRequest): Record<string, unknown> {
    if (!req.body) return {};
    const raw = req.isBase64Encoded ? atob(req.body) : req.body;
    if (raw.length > MAX_BODY) throw new HttpError(413, 'body_too_large');
    try {
      const b = JSON.parse(raw);
      if (b && typeof b === 'object' && !Array.isArray(b)) return b as Record<string, unknown>;
    } catch { /* fall through */ }
    throw new HttpError(400, 'invalid_json');
  }

  function roomCode(req: HttpRequest): string {
    const code = (req.pathParameters?.code ?? '').toUpperCase();
    const ok = code.length === CODE_LENGTH && [...code].every(c => CODE_ALPHABET.includes(c));
    if (!ok) throw new HttpError(404, 'room_not_found');
    return code;
  }

  async function route(req: HttpRequest, targetArn?: string): Promise<HttpResponse> {
    await deps.ready;
    switch (req.routeKey) {
      case 'POST /rooms': {
        const token = newToken();
        const hash = await sha256(token);
        for (let i = 0; i < 10; i++) {
          const now = deps.now();
          const room = newRoom(newCode(), hash, newSeed(), now);
          if (await deps.store.create(room, Math.floor(now / 1000))) {
            return reply(201, { code: room.code, token, seat: 0, side: 0, state: view(room, 0, now) });
          }
        }
        throw new HttpError(503, 'no_free_code');
      }
      case 'POST /rooms/{code}/join': {
        const code = roomCode(req);
        const token = newToken();
        const hash = await sha256(token);
        const { room, now } = await mutate(code, (r, t) => { closeIfDue(r, t); join(r, hash, t); }, targetArn);
        return reply(200, { code, token, seat: 1, side: sideOf(room, 1), state: view(room, 1, now) });
      }
      case 'GET /rooms/{code}': {
        const code = roomCode(req);
        const hash = await tokenHash(req);
        let seat: Seat = 0;
        const s = req.queryStringParameters?.since;
        const since = s !== undefined && /^\d{1,4}$/.test(s) ? Number(s) : undefined;
        const { room, now } = await mutate(code, (r, t) => { seat = seatOf(r, hash); closeIfDue(r, t); }, targetArn);
        return reply(200, view(room, seat, now, since));
      }
      case 'PUT /rooms/{code}/draft':
      case 'POST /rooms/{code}/commit': {
        const code = roomCode(req);
        const hash = await tokenHash(req);
        let seat: Seat = 0;
        const body = parseBody(req);
        const move = parseMove(body.move);
        const isCommit = req.routeKey.endsWith('commit');
        const since = typeof body.since === 'number' ? body.since : undefined;
        const { room, now } = await mutate(code, (r, t) => {
          seat = seatOf(r, hash);
          closeIfDue(r, t);
          if (isCommit) commit(r, seat, body.turn, move, t); else draft(r, seat, body.turn, move);
        }, targetArn);
        return reply(200, view(room, seat, now, since));
      }
      case 'POST /rooms/{code}/emote': {
        const code = roomCode(req);
        const hash = await tokenHash(req);
        let seat: Seat = 0;
        const body = parseBody(req);
        const { room, now } = await mutate(code, (r, t) => { seat = seatOf(r, hash); closeIfDue(r, t); emote(r, seat, body.id, t); }, targetArn);
        return reply(200, view(room, seat, now, typeof body.since === 'number' ? body.since : undefined));
      }
      case 'POST /rooms/{code}/rematch': {
        const code = roomCode(req);
        const hash = await tokenHash(req);
        let seat: Seat = 0;
        const seed = newSeed();
        const { room, now } = await mutate(code, (r, t) => { seat = seatOf(r, hash); closeIfDue(r, t); rematch(r, seat, seed, t); }, targetArn);
        return reply(200, view(room, seat, now));
      }
      default:
        throw new HttpError(404, 'not_found');
    }
  }

  return {
    /** Handles one API Gateway request. */
    async http(req: HttpRequest, targetArn?: string): Promise<HttpResponse> {
      try {
        return await route(req, targetArn);
      } catch (e) {
        if (e instanceof HttpError) {
          // A rejected write still returns enough to resync when the caller is a player.
          return reply(e.status, { error: e.code });
        }
        log('error', { route: req.routeKey, error: String(e), stack: (e as Error)?.stack });
        return reply(500, { error: 'internal' });
      }
    },

    /** Handles the scheduled backstop close. Safe to run late, twice or after the turn closed. */
    async scheduledClose(ev: CloseEvent, targetArn?: string): Promise<{ closed: boolean }> {
      await deps.ready;
      const { code, game, n } = ev.ragdojoClose;
      try {
        const { value } = await mutate(code, (r, t) => {
          if (r.phase !== 'planning' || r.game !== game || turnIndex(r) !== n) return false;
          // Within the ±1 s tolerance: the scheduler may fire a little before deadline + grace.
          if (t < r.deadline) return false;
          closeTurn(r, t);
          return true;
        }, targetArn);
        return { closed: value };
      } catch (e) {
        if (e instanceof HttpError && e.status === 404) return { closed: false };
        throw e;
      }
    },
  };
}
export type App = ReturnType<typeof createApp>;

function base64url(b: Uint8Array): string {
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256(s: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  return Array.from(d, x => x.toString(16).padStart(2, '0')).join('');
}

/** Seat whose token hash matches; throws before any change, so a bad token never claims a close. */
function seatOf(room: Room, hash: string): Seat {
  const seat = room.tokens.findIndex(t => t !== null && timingSafeEqual(t, hash));
  if (seat < 0) throw new HttpError(403, 'invalid_token');
  return seat as Seat;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
