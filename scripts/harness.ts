// AI-vs-AI harness: plays N matches and prints the balance signals from SPEC
// ("Cómo sabemos que funciona").
//   npx tsx scripts/harness.ts [count=20] [difficulty=medio] [personality Rojo] [personality Azul] [firstSeed=1]
import { chooseMove } from '../src/ai/search';
import type { AgentConfig, Difficulty, Personality } from '../src/ai/agent';
import { mixSeed } from '../src/core/math';
import { initPhysics, newMatch, resolveTurn } from '../src/core/sim';
import type { Move, Side } from '../src/core/types';
import { DISMEMBER_ARM, DISMEMBER_LEG } from '../src/core/params';

const N = Number(process.argv[2] ?? 20);
const difficulty = (process.argv[3] ?? 'medio') as Difficulty;
const p0 = (process.argv[4] ?? 'equilibrado') as Personality;
const p1 = (process.argv[5] ?? p0) as Personality;
const first = Number(process.argv[6] ?? 1);
const MAX_TURNS = 60;

async function main() {
  await initPhysics();
  const cfg: [AgentConfig, AgentConfig] = [{ difficulty, personality: p0 }, { difficulty, personality: p1 }];
  const turnsPerRound: number[] = [];
  const reasons: Record<string, number> = {};
  const wins = [0, 0];
  let third = 0, dism = 0, hits = 0, points = 0, grips = 0, replays = 0, unfinished = 0, decisions = 0, lines = 0, evaluated = 0;
  let ms = 0;
  const imps: number[] = [];
  const t0 = performance.now();
  for (let seed = first; seed < first + N; seed++) {
    let m = newMatch(seed);
    let turns = 0;
    while (m.winner === null && turns < MAX_TURNS) {
      const moves = ([0, 1] as Side[]).map(side => {
        const t = performance.now();
        const d = chooseMove(m, side, cfg[side], mixSeed(seed, turns * 2 + side));
        ms += performance.now() - t; decisions++; evaluated += d.evaluated;
        if (d.line) lines++;
        return d.move;
      }) as [Move, Move];
      const out = resolveTurn(m, moves);
      for (const e of out.events) {
        if (e.t === 'dismember') dism++;
        else if (e.t === 'hit') { hits++; points += e.points; imps.push(e.impulse); }
        else if (e.t === 'grip') grips++;
        else if (e.t === 'round') {
          if (e.result.replay) { replays++; continue; }
          turnsPerRound.push(e.result.turn);
          reasons[e.result.reason] = (reasons[e.result.reason] ?? 0) + 1;
        }
      }
      m = out.match; turns++;
    }
    if (m.winner === null) { unfinished++; continue; }
    wins[m.winner]++;
    if (m.rounds.filter(r => !r.replay).length === 3) third++;
    process.stderr.write(`partida ${seed}: gana ${m.winner === 0 ? 'Rojo' : 'Azul'} ${m.wins[0]}-${m.wins[1]} (${m.rounds.filter(r => !r.replay).map(r => `${r.reason}@T${r.turn}`).join(', ')})\n`);
  }
  const done = N - unfinished;
  const sorted = [...turnsPerRound].sort((a, b) => a - b);
  const median = sorted.length ? (sorted.length % 2 ? sorted[sorted.length >> 1] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2) : NaN;
  const nRounds = turnsPerRound.length;
  const pct = (a: number, b: number) => (b ? ((100 * a) / b).toFixed(0) + '%' : '-');
  const rows: [string, string, string][] = [
    ['Partidas', `${done} de ${N} (${difficulty}, ${p0} vs ${p1})`, ''],
    ['Turnos por round (mediana)', String(median), '3 a 5'],
    ['Partidas decididas en el 3er round', pct(third, done), '>= 30%'],
    ...Object.entries(reasons).sort().map(([k, v]) => [`Rounds por ${k}`, pct(v, nRounds), '<= 70%'] as [string, string, string]),
    ['Extremidades arrancadas por partida', (dism / Math.max(done, 1)).toFixed(2), '~1'],
    ['Victorias Rojo / Azul', `${pct(wins[0], done)} / ${pct(wins[1], done)}`, '50% ± 5'],
    ['Golpes por partida', (hits / Math.max(done, 1)).toFixed(1), ''],
    ['Puntos por golpe', hits ? (points / hits).toFixed(1) : '-', ''],
    ['Impulso por golpe p50 / p90 / máx (N·s)', imps.length ? (() => { const q = [...imps].sort((a, b) => a - b); const at = (f: number) => q[Math.floor(f * (q.length - 1))].toFixed(0); return `${at(0.5)} / ${at(0.9)} / ${q[q.length - 1].toFixed(0)}`; })() : '-', `brazo ${DISMEMBER_ARM}, pierna ${DISMEMBER_LEG}`],
    ['Agarres por partida', (grips / Math.max(done, 1)).toFixed(1), ''],
    ['Rounds repetidos (empate)', String(replays), ''],
    ['ms por decisión', (ms / decisions).toFixed(0), ''],
    ['Jugadas simuladas por decisión', (evaluated / decisions).toFixed(0), ''],
    ['Frases por decisión', pct(lines, decisions), ''],
    ['Tiempo total', ((performance.now() - t0) / 1000).toFixed(0) + ' s', ''],
  ];
  const w0 = Math.max(...rows.map(r => r[0].length)), w1 = Math.max(...rows.map(r => r[1].length));
  console.log(`| ${'Señal'.padEnd(w0)} | ${'Valor'.padEnd(w1)} | Meta |`);
  console.log(`| ${'-'.repeat(w0)} | ${'-'.repeat(w1)} | --- |`);
  for (const r of rows) console.log(`| ${r[0].padEnd(w0)} | ${r[1].padEnd(w1)} | ${r[2]} |`);
}

main();
