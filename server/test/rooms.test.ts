import { beforeAll, describe, expect, it } from 'vitest';
import { rng } from '../../src/core/math';
import { currentMove, initPhysics, resolveTurn } from '../../src/core/sim';
import type { MatchState, Mode, Move } from '../../src/core/types';
import { createApp, type HttpRequest } from '../src/app';
import { GRACE_MS, PLAN_MS, START_MS } from '../src/config';
import { MemoryScheduler } from '../src/scheduler';
import { MemoryStore } from '../src/store';
import type { Room } from '../src/types';

beforeAll(async () => { await initPhysics(); });

const T0 = 1_800_000_000_000;
const MODES: Mode[] = ['c', 'e', 'h', 'r'];
const hold = (): Move => ({ joints: Array<Mode>(9).fill('h'), grips: [false, false] });

/** Store whose reads wait until `n` reads are pending, to force concurrent read-modify-write. */
class BarrierStore extends MemoryStore {
  private waiting: (() => void)[] = [];
  hold = 0;
  async get(code: string): Promise<Room | null> {
    if (this.hold > 0) {
      await new Promise<void>(res => {
        this.waiting.push(res);
        if (this.waiting.length >= this.hold) { this.hold = 0; this.waiting.splice(0).forEach(f => f()); }
      });
    }
    return super.get(code);
  }
}

function setup() {
  const store = new BarrierStore();
  const scheduler = new MemoryScheduler();
  const clock = { t: T0 };
  const app = createApp({ store, scheduler, now: () => clock.t, ready: initPhysics() });
  const call = async (routeKey: string, opts: { code?: string; token?: string; body?: unknown; since?: number } = {}) => {
    const req: HttpRequest = {
      routeKey,
      pathParameters: opts.code ? { code: opts.code } : undefined,
      queryStringParameters: opts.since !== undefined ? { since: String(opts.since) } : undefined,
      headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {},
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    };
    const res = await app.http(req, 'arn:test');
    return { status: res.statusCode, body: JSON.parse(res.body) };
  };
  async function room() {
    const a = await call('POST /rooms');
    expect(a.status).toBe(201);
    const b = await call('POST /rooms/{code}/join', { code: a.body.code });
    expect(b.status).toBe(200);
    const code: string = a.body.code;
    // Player helpers by seat (0 = creator, 1 = joiner).
    const tok = [a.body.token as string, b.body.token as string];
    const get = (seat: number, since?: number) => call('GET /rooms/{code}', { code, token: tok[seat], since });
    const draft = (seat: number, turn: number, move: Move) => call('PUT /rooms/{code}/draft', { code, token: tok[seat], body: { turn, move } });
    const commit = (seat: number, turn: number, move: Move) => call('POST /rooms/{code}/commit', { code, token: tok[seat], body: { turn, move } });
    return { code, tok, a, b, get, draft, commit };
  }
  return { store, scheduler, clock, app, call, room };
}

describe('sala online', () => {
  it('partida completa por HTTP: jugadas reveladas, hashes iguales a la simulación local', async () => {
    const { room, clock, scheduler } = setup();
    const r = await room();
    expect(r.a.body.side).toBe(0); // creator is Rojo
    expect(r.b.body.side).toBe(1);
    expect(r.b.body.state.phase).toBe('planning');
    expect(r.b.body.state.turn.deadline).toBe(T0 + START_MS + PLAN_MS);
    expect(scheduler.requests).toHaveLength(1);

    const rand = rng(42);
    let local: MatchState = (await r.get(0)).body.match;
    for (let n = 0; n < 60; n++) {
      const st = (await r.get(0, n)).body;
      if (st.phase === 'over') break;
      expect(st.turn.n).toBe(n);
      clock.t = st.turn.planStart + 2000;
      const moves = ([0, 1] as const).map(s => {
        const m = currentMove(local, s);
        for (let i = 0; i < 3; i++) m.joints[Math.floor(rand() * 9)] = MODES[Math.floor(rand() * 4)];
        if (rand() < 0.15) m.grips[0] = !m.grips[0];
        return m;
      });
      await r.draft(0, n, moves[0]);
      expect((await r.commit(0, n, moves[0])).status).toBe(200);
      const second = await r.commit(1, n, moves[1]); // joiner is Azul (side 1)
      expect(second.status).toBe(200);
      // The second committer gets the reveal in its own response.
      const t = second.body.turns.at(-1);
      expect(t.n).toBe(n);
      expect(t.moves).toEqual(moves);
      expect(t.auto).toEqual([false, false]);
      // The other phone gets it on its next poll.
      const poll = (await r.get(0, n)).body;
      expect(poll.turns).toHaveLength(1);
      expect(poll.turns[0].hash).toBe(t.hash);
      local = resolveTurn(local, t.moves).match;
      expect(local.history.at(-1)!.hash).toBe(t.hash);
      expect(poll.match.history.at(-1).hash).toBe(t.hash);
    }
    const end = (await r.get(1)).body;
    expect(end.phase).toBe('over');
    expect(end.result.reason).toBe('partida');
    expect(end.result.winner).toBe(local.winner);
    expect(end.turns.length).toBe(local.history.length);
  });

  it('la jugada del rival queda oculta hasta resolver', async () => {
    const { room } = setup();
    const r = await room();
    const secret: Move = { joints: ['c', 'e', 'c', 'e', 'r', 'c', 'e', 'r', 'c'], grips: [true, false] };
    await r.draft(0, 0, secret);
    let rival = (await r.get(1)).body;
    expect(rival.turn.rival).toEqual({ committed: false });
    expect(rival.turn.you).toEqual({ draft: null, commit: null });
    expect(JSON.stringify(rival)).not.toContain('"c","e","c","e"');
    await r.commit(0, 0, secret);
    rival = (await r.get(1)).body;
    expect(rival.turn.rival).toEqual({ committed: true });
    expect(JSON.stringify(rival)).not.toContain('"c","e","c","e"');
    expect(rival.turns).toEqual([]);
    // Own draft and commit come back (reconnection).
    const own = (await r.get(0)).body;
    expect(own.turn.you.commit).toEqual(secret);
    // Revealed only once both are in.
    const done = await r.commit(1, 0, hold());
    expect(done.body.turns[0].moves[0]).toEqual(secret);
  });

  it('dos cierres concurrentes resuelven el turno una sola vez', async () => {
    const { room, clock, store, scheduler, app } = setup();
    const r = await room();
    const st = (await r.get(0)).body;
    await r.draft(0, 0, { ...hold(), joints: Array<Mode>(9).fill('c') });
    clock.t = st.turn.closeAt + 1;
    const writes = store.writes;
    store.hold = 3; // both phones' polls and the scheduled event read before anyone writes
    const [p0, p1, ev] = await Promise.all([
      r.get(0, 0), r.get(1, 0), app.scheduledClose({ ragdojoClose: { code: r.code, game: 0, n: 0 } }, 'arn:test'),
    ]);
    expect(store.writes - writes).toBe(1);
    expect(p0.body.turns).toHaveLength(1);
    expect(p1.body.turns).toHaveLength(1);
    expect(p0.body.turns[0].hash).toBe(p1.body.turns[0].hash);
    expect(ev.closed === true ? 1 : 0).toBeLessThanOrEqual(1);
    const room1 = JSON.parse(store.items.get(r.code)!) as Room;
    expect(room1.log).toHaveLength(1);
    expect(room1.match.history).toHaveLength(1);
    expect(scheduler.requests.filter(q => q.n === 1)).toHaveLength(1);
    // A late scheduled event for the closed turn does nothing.
    expect((await app.scheduledClose({ ragdojoClose: { code: r.code, game: 0, n: 0 } }, 'arn:test')).closed).toBe(false);
    expect(store.writes - writes).toBe(1);
  });

  it('al agotarse el tiempo cuenta el último borrador; sin borrador se repiten los estados', async () => {
    const { room, clock } = setup();
    const r = await room();
    const m0: Move = { joints: ['c', 'h', 'h', 'e', 'h', 'h', 'h', 'r', 'h'], grips: [false, false] };
    const m1: Move = { joints: ['h', 'e', 'h', 'h', 'c', 'h', 'r', 'h', 'h'], grips: [false, false] };
    await r.commit(0, 0, m0);
    await r.commit(1, 0, m1);
    let st = (await r.get(0, 1)).body;
    expect(st.turn.n).toBe(1);
    const d1: Move = { joints: ['e', 'e', 'h', 'h', 'h', 'h', 'h', 'h', 'r'], grips: [false, false] };
    const d2: Move = { joints: ['r', 'e', 'h', 'h', 'h', 'h', 'h', 'h', 'r'], grips: [false, false] };
    await r.draft(0, 1, d1);
    await r.draft(0, 1, d2);
    // Inside the tolerance the turn is still open.
    clock.t = st.turn.deadline + GRACE_MS;
    expect((await r.get(1, 1)).body.turns).toHaveLength(0);
    clock.t = st.turn.closeAt + 1;
    // A commit that arrives late is rejected, and its request closes the turn.
    expect((await r.commit(1, 1, hold())).body.error).toBe('turn_closed');
    st = (await r.get(1, 1)).body;
    expect(st.turns).toHaveLength(1);
    expect(st.turns[0].moves[0]).toEqual(d2);
    expect(st.turns[0].moves[1].joints).toEqual(m1.joints);
    expect(st.turns[0].auto).toEqual([true, true]);
  });

  it('tres turnos sin interacción son abandono y pierde quien abandona', async () => {
    const { room, clock } = setup();
    const r = await room();
    for (let n = 0; n < 3; n++) {
      const st = (await r.get(0, n)).body;
      expect(st.phase).toBe('planning');
      if (n === 0) await r.draft(1, 0, hold()); // a draft is interaction: resets the count
      await r.commit(0, n, hold());
      clock.t = st.turn.closeAt + 1;
      const after = (await r.get(0, n)).body;
      expect(after.idle).toEqual([0, n === 0 ? 0 : n]);
    }
    const st = (await r.get(0, 3)).body;
    expect(st.phase).toBe('planning');
    await r.commit(0, 3, hold());
    clock.t = st.turn.closeAt + 1;
    const end = (await r.get(1)).body;
    expect(end.phase).toBe('over');
    expect(end.result).toEqual({ winner: 0, reason: 'abandono', abandoned: [1] });
    expect(end.turns).toHaveLength(3); // the abandoned turn is not played
  });

  it('la revancha intercambia los colores', async () => {
    const { room, clock, call } = setup();
    const r = await room();
    // End the first match quickly: nobody plays for three turns.
    for (let n = 0; n < 3; n++) clock.t = (await r.get(0)).body.turn.closeAt + 1;
    const over = (await r.get(0)).body;
    expect(over.result).toEqual({ winner: null, reason: 'abandono', abandoned: [0, 1] });
    const first = await call('POST /rooms/{code}/rematch', { code: r.code, token: r.tok[1] });
    expect(first.body.rematch).toEqual({ you: true, rival: false });
    expect(first.body.phase).toBe('over');
    const both = await call('POST /rooms/{code}/rematch', { code: r.code, token: r.tok[0] });
    expect(both.body.phase).toBe('planning');
    expect(both.body.game).toBe(1);
    expect(both.body.side).toBe(1); // creator is Azul now
    expect((await r.get(1)).body.side).toBe(0);
    expect(both.body.turns).toEqual([]);
    expect(both.body.match.history).toEqual([]);
    // Sides follow the new colors: seat 1 (now Rojo) commits Rojo's move.
    const rojo: Move = { joints: ['c', 'c', 'h', 'h', 'h', 'h', 'h', 'h', 'h'], grips: [false, false] };
    await r.commit(1, 0, rojo);
    const res = await r.commit(0, 0, hold());
    expect(res.body.turns[0].moves[0]).toEqual(rojo);
  });

  it('rechaza tokens inválidos, salas llenas y jugadas mal formadas', async () => {
    const { room, call } = setup();
    const r = await room();
    expect((await call('GET /rooms/{code}', { code: r.code })).status).toBe(401);
    const bad = await call('GET /rooms/{code}', { code: r.code, token: 'x'.repeat(32) });
    expect(bad.status).toBe(403);
    expect(bad.body.error).toBe('invalid_token');
    expect((await call('POST /rooms/{code}/commit', { code: r.code, token: 'y'.repeat(32), body: { turn: 0, move: hold() } })).status).toBe(403);
    expect((await call('POST /rooms/{code}/join', { code: r.code })).status).toBe(409);
    expect((await call('GET /rooms/{code}', { code: 'ZZZZZ', token: r.tok[0] })).status).toBe(404);
    expect((await r.commit(0, 0, { joints: ['x'], grips: [false, false] } as unknown as Move)).body.error).toBe('invalid_move');
    expect((await r.commit(0, 5, hold())).body.error).toBe('turn_closed');
    expect((await call('POST /rooms/{code}/emote', { code: r.code, token: r.tok[0], body: { id: 'insulto' } })).status).toBe(400);
  });

  it('emotes llegan al rival con número de secuencia', async () => {
    const { room, call, clock } = setup();
    const r = await room();
    expect((await call('POST /rooms/{code}/emote', { code: r.code, token: r.tok[0], body: { id: 'aplauso' } })).status).toBe(200);
    expect((await call('POST /rooms/{code}/emote', { code: r.code, token: r.tok[0], body: { id: 'burla' } })).status).toBe(429);
    clock.t += 1000;
    await call('POST /rooms/{code}/emote', { code: r.code, token: r.tok[0], body: { id: 'otra' } });
    const em = (await r.get(1)).body.emotes;
    expect(em.map((e: { seq: number; id: string; side: number }) => [e.seq, e.id, e.side])).toEqual([[1, 'aplauso', 0], [2, 'otra', 0]]);
  });
});
