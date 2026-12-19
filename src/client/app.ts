// Screens and turn flow for Práctica, Local and Replay.
import { JOINTS, P } from '../core/body';
import { RULES_VERSION, TURNS_PER_ROUND } from '../core/params';
import { cloneMove, currentMove, gone, newMatch, resolveTurn } from '../core/sim';
import type { AgentConfig, Decision, Difficulty, Personality } from '../ai/agent';
import type { GameEvent, MatchState, Mode, Move, RoundResult, Side, TurnOutput } from '../core/types';
import { GhostResult, requestDecision, requestGhost, warmUp } from './compute';
import { headPos } from './render';
import { Stage } from './stage';
import { TipKey, prefs, savePrefs } from './storage';
import { ICON_CCW, ICON_CW, ICON_GRIP, MODE, SIDE_PAL, iconSvg, reducedMotion } from './theme';
import {
  REASON_WORD, ReplayData, changedJoints, clockwiseMode, counterClockwiseMode, decodeReplay, describeEvent,
  encodeReplay, jointName, roundTitle, sideName, widthForTurn,
} from './rules';

type Screen = 'home' | 'setup' | 'plan' | 'reveal' | 'resolve' | 'round' | 'end' | 'replayLoad' | 'replay';

interface TurnPlay { pre: MatchState; out: TurnOutput; moves: [Move, Move] }

interface Live {
  mode: 'practica' | 'local';
  match: MatchState;
  cfg: AgentConfig;
  planSide: Side;
  plans: [Move | null, Move | null];
  edit: Move;
  sel: number | null;
  ai: Promise<Decision> | null;
  aiDone: Decision | null;
  guided: boolean;
  last: TurnPlay | null;
  stats: { hits: [number, number]; dism: [number, number] };
  shownEvents: GameEvent[];
  resolved: boolean;
  lastLine: string | null;
}

const DIFF: { k: Difficulty; t: string }[] = [{ k: 'facil', t: 'Fácil' }, { k: 'medio', t: 'Media' }, { k: 'dificil', t: 'Difícil' }];
const PERS: { k: Personality; t: string }[] = [
  { k: 'equilibrado', t: 'Equilibrada' }, { k: 'agresivo', t: 'Agresiva' }, { k: 'defensivo', t: 'Defensiva' }, { k: 'impredecible', t: 'Impredecible' },
];
const diffWord = (d: Difficulty) => DIFF.find(x => x.k === d)!.t.toLowerCase();

const TIPS: Record<TipKey, string> = {
  hit: '¡Golpe! Pegar rápido da puntos. Si nadie cae, ganan los puntos.',
  grip: '¡Agarre! Mientras agarras no anotas golpes. Apaga el agarre para soltar.',
  fall: 'Solo manos, antebrazos y piernas pueden tocar el piso. Arrodillarse sí vale; sentarse, no.',
  out: 'Tocar el piso más allá de la orilla roja es salida, estilo sumo.',
  dismember: 'Un golpe muy fuerte arranca una extremidad. Perder una pierna entera es KO.',
};

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

function randomSeed(): number {
  try { return crypto.getRandomValues(new Uint32Array(1))[0]; } catch { return (Math.random() * 2 ** 32) >>> 0; }
}

// joints shown in each panel column (Move order indices)
const BACK_COL = [2, 4, 6, 8];
const FRONT_COL = [1, 3, 5, 7];

export class App {
  private el: Record<string, HTMLElement> = {};
  private stage: Stage;
  private screen: Screen = 'home';
  private live: Live | null = null;
  private ghostOn = prefs().ghost;
  private ghostTimer = 0;
  private bubbleText: string | null = null;
  private tipTimer = 0;
  private pendingTip: TipKey | null = null;
  private replay: {
    data: ReplayData; turns: TurnPlay[]; idx: number; playing: boolean; token: number; verified: string; ok: boolean; speed: number;
  } | null = null;
  private flowToken = 0;

  constructor(root: HTMLElement) {
    root.innerHTML = `
      <div class="app" id="app-root">
        <div class="title" id="title"><h1>Ragdojo</h1><p>Peleas por turnos con muñecos de física</p></div>
        <header class="hud hidden" id="hud"></header>
        <div class="arena" id="arena" role="img" aria-label="Arena: Rojo a la izquierda y Azul a la derecha sobre un tatami al atardecer">
          <canvas id="cv"></canvas>
          <div class="ov tlabel" id="tlabel"></div>
          <div class="ov pill hidden" id="pill"></div>
          <div class="ov banner hidden" id="banner" aria-live="polite"></div>
          <div class="ov bubble hidden" id="bubble" aria-live="polite"></div>
          <div class="ov tip hidden" id="tip" role="status"></div>
          <button class="exit hidden" id="exit" aria-label="Salir de la partida">✕</button>
        </div>
        <section class="panel" id="panel"></section>
        <div class="curtain hidden" id="curtain"></div>
        <div class="sheet hidden" id="sheet"></div>
      </div>`;
    for (const id of ['app-root', 'title', 'hud', 'arena', 'cv', 'tlabel', 'pill', 'banner', 'bubble', 'tip', 'exit', 'panel', 'curtain', 'sheet']) {
      this.el[id] = root.querySelector('#' + id) as HTMLElement;
    }
    this.stage = new Stage(this.el.cv as HTMLCanvasElement, this.el.arena);
    this.stage.onFrame = () => this.onFrame();
    this.el.panel.addEventListener('click', e => this.onClick(e));
    this.el.curtain.addEventListener('click', e => this.onClick(e));
    this.el.sheet.addEventListener('click', e => this.onClick(e));
    this.el.exit.addEventListener('click', () => this.askExit());
    this.el.tip.addEventListener('click', () => this.hideTip());
    this.el.arena.addEventListener('click', () => { if (this.screen === 'reveal') this.resolveNow(); });
    warmUp();

    const m = /replay=([A-Za-z0-9_-]+)/.exec(location.hash);
    if (m) this.loadReplay(m[1]); else this.home();
  }

  // ------------------------------------------------------------ helpers

  private setScreen(s: Screen) {
    this.screen = s;
    const home = s === 'home' || s === 'setup';
    this.el['app-root'].classList.toggle('home', home);
    this.el.title.classList.toggle('hidden', !home);
    this.el.hud.classList.toggle('hidden', home);
    this.el.exit.classList.toggle('hidden', home || s === 'replayLoad');
    this.el.panel.classList.remove('pad');
    this.el.banner.classList.add('hidden');
    this.setPill(null);
    if (s !== 'plan' && s !== 'resolve') this.hideTip();
    this.stage.resize();
  }

  private setPill(text: string | null, bg = '#ffd27a') {
    const p = this.el.pill;
    if (!text) { p.classList.add('hidden'); return; }
    p.classList.remove('hidden'); p.textContent = text; p.style.background = bg;
  }

  private banner(big: string, sub: string, col = '#ffd27a') {
    const b = this.el.banner;
    b.classList.remove('hidden');
    b.innerHTML = `<div class="big" style="color:${col}">${esc(big)}</div>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}`;
  }

  private tatamiLabel(width: number, shrinking: boolean) {
    this.el.tlabel.textContent = `Tatami ${width.toFixed(1)} m${shrinking ? ' · se encoge' : ''}`;
  }

  private bubble(text: string | null) { this.bubbleText = text; this.onFrame(); }

  private onFrame() {
    const b = this.el.bubble;
    if (!this.bubbleText) { b.classList.add('hidden'); return; }
    const [hx, hy] = headPos(this.stage.scene.frame, 1);
    let [x, y] = this.stage.renderer.screenOf(hx, hy);
    const W = this.stage.renderer.view.W;
    x = Math.max(100, Math.min(W - 100, x));
    y = Math.max(70, y - 26);
    b.style.left = x + 'px'; b.style.top = y + 'px';
    if (b.textContent !== this.bubbleText) b.textContent = this.bubbleText;
    b.classList.remove('hidden');
  }

  private showTip(k: TipKey | string) {
    const text = (TIPS as Record<string, string>)[k] ?? k;
    const t = this.el.tip;
    t.textContent = text;
    t.classList.remove('hidden');
    clearTimeout(this.tipTimer);
    this.tipTimer = window.setTimeout(() => this.hideTip(), 5500);
  }
  private hideTip() { this.el.tip.classList.add('hidden'); }

  private tipOnce(k: TipKey) {
    const p = prefs();
    if (p.tips[k] || this.pendingTip) return;
    this.pendingTip = k;
    savePrefs({ tips: { ...p.tips, [k]: true } });
  }

  private hud(points: [number, number], opts: { left?: Side; mid?: string; sub?: string } = {}) {
    const lv = this.live;
    const left: Side = opts.left ?? 0;
    const right = (1 - left) as Side;
    let who: [string, string] = ['Rojo', 'Azul'];
    let mid = '', sub = '';
    if (lv) {
      const m = lv.match;
      if (lv.mode === 'practica') who = ['Tú · Rojo', `Azul · IA ${diffWord(lv.cfg.difficulty)}`];
      else who = ['Rojo · persona', 'Azul · persona'];
      mid = `Round ${m.round} · ${m.wins[0]}–${m.wins[1]}`;
      const t = m.rs.turn;
      sub = t > TURNS_PER_ROUND ? 'Muerte súbita' : `Turno ${Math.min(t, TURNS_PER_ROUND)} de ${TURNS_PER_ROUND}`;
    } else if (this.replay) {
      const r = this.replay;
      const tp = r.turns[Math.min(r.idx, r.turns.length - 1)];
      const m = tp ? tp.pre : newMatch(r.data.seed);
      mid = `Round ${m.round} · ${m.wins[0]}–${m.wins[1]}`;
      sub = `Replay · turno ${Math.min(r.idx + 1, r.turns.length)} de ${r.turns.length}`;
    }
    if (opts.mid !== undefined) mid = opts.mid;
    if (opts.sub !== undefined) sub = opts.sub;
    const cell = (s: Side, cls: string) =>
      `<div class="side ${cls}"><span class="who" style="color:${s === 0 ? '#ffb3aa' : '#a9ccff'}">${esc(who[s])}</span><span class="pts" data-pts="${s}" style="color:${SIDE_PAL[s].text}">${points[s]}</span></div>`;
    this.el.hud.innerHTML = `${cell(left, 'l')}<div class="mid"><b>${esc(mid)}</b><span>${esc(sub)}</span></div>${cell(right, 'r')}`;
  }

  private bumpPoints(side: Side, value: number) {
    const e = this.el.hud.querySelector(`[data-pts="${side}"]`) as HTMLElement | null;
    if (!e) return;
    e.textContent = String(value);
    e.classList.add('bump');
    setTimeout(() => e.classList.remove('bump'), 160);
  }

  // ------------------------------------------------------------ home

  home() {
    this.flowToken++;
    this.live = null; this.replay = null;
    this.stage.setMirror(false);
    this.stage.paused = false;
    this.setScreen('home');
    this.bubble(null); this.hideTip();
    const demo = newMatch(7);
    this.stage.clearOverlays(); this.stage.clearEffects();
    this.stage.showState(demo.rs);
    this.tatamiLabel(demo.rs.width, false);
    const p = this.el.panel;
    p.className = 'panel home-menu';
    p.innerHTML = `
      <button class="btn-big play" data-act="play">Jugar contra IA</button>
      <button class="btn local" data-act="local">Local · 2 jugadores, 1 teléfono</button>
      <div class="row2">
        <button class="soon" disabled>Online · pronto</button>
        <button class="rep" data-act="replays">Replays</button>
      </div>
      <div class="card"><b class="t">Cómo se gana</b><span>No toques el piso con algo que no sean manos, antebrazos o piernas, y no te salgas del tatami. Si nadie cae, ganan los puntos.</span></div>`;
  }

  private setup() {
    this.setScreen('setup');
    const pr = prefs();
    const p = this.el.panel;
    p.className = 'panel pad';
    p.innerHTML = `
      <h2 class="h2">Práctica contra IA</h2>
      <span class="muted">Dificultad</span>
      <div class="chips" role="group" aria-label="Dificultad">${DIFF.map(d => `<button class="chip" data-act="diff" data-v="${d.k}" aria-pressed="${pr.difficulty === d.k}">${d.t}</button>`).join('')}</div>
      <span class="muted">Personalidad</span>
      <div class="chips" role="group" aria-label="Personalidad">${PERS.map(d => `<button class="chip" data-act="pers" data-v="${d.k}" aria-pressed="${pr.personality === d.k}">${d.t}</button>`).join('')}</div>
      <button class="btn-big mt-auto" data-act="start-practica">Empezar</button>
      <button class="btn ghosty" data-act="home">Volver</button>`;
  }

  // ------------------------------------------------------------ live match

  private startMatch(mode: 'practica' | 'local', cfg: AgentConfig, guided: boolean) {
    const match = newMatch(randomSeed());
    this.replay = null;
    this.live = {
      mode, match, cfg, planSide: 0, plans: [null, null], edit: currentMove(match, 0), sel: null,
      ai: null, aiDone: null, guided, last: null, stats: { hits: [0, 0], dism: [0, 0] }, shownEvents: [], resolved: false, lastLine: null,
    };
    this.beginTurn();
  }

  private beginTurn() {
    const lv = this.live!;
    const token = ++this.flowToken;
    lv.plans = [null, null];
    lv.planSide = 0;
    lv.last = null;
    lv.aiDone = null;
    this.stage.setMirror(false);
    this.stage.clearOverlays();
    this.stage.showState(lv.match.rs);
    this.bubble(null);
    if (lv.mode === 'practica') {
      const seed = (lv.match.seed ^ Math.imul(lv.match.history.length + 1, 0x9e3779b1)) >>> 0;
      const ai = requestDecision(lv.match, 1, lv.cfg, seed);
      lv.ai = ai;
      ai.then(d => {
        if (this.live !== lv || lv.ai !== ai) return;
        lv.aiDone = d;
        if (d.line) lv.lastLine = d.line;
        if (d.line && this.screen === 'plan' && token === this.flowToken) this.bubble(d.line);
      }).catch(err => console.warn('IA falló, repite su jugada', err));
      if (lv.match.history.length === 0 && lv.guided) this.bubble('Tranquilo, soy la fácil.');
      this.plan();
    } else {
      this.curtain(0);
    }
  }

  private curtain(side: Side) {
    const c = this.el.curtain;
    const name = sideName(side);
    const lv = this.live!;
    const first = side === 0;
    const msg = first
      ? (lv.match.history.length === 0 ? 'Rojo planea primero. Azul, no mires.' : 'Pásale el teléfono a Rojo, sin mirar.')
      : 'Rojo ya comprometió su jugada. Pásale el teléfono a Azul, sin mirar.';
    const pal = SIDE_PAL[side];
    c.className = `curtain ${side === 0 ? 'red' : 'blue'}`;
    c.innerHTML = `
      <svg width="120" height="120" viewBox="0 0 120 120" aria-hidden="true">
        <circle cx="60" cy="60" r="56" fill="${pal.t}"/>
        <circle cx="60" cy="38" r="14" fill="${pal.f}" stroke="#10204f" stroke-width="3"/>
        <path d="M46 35 H74 M47 35 L36 42" stroke="#fff" stroke-width="4" stroke-linecap="round" fill="none"/>
        <path d="M60 52 V82 M60 60 L42 74 M60 60 L78 70 M60 82 L48 104 M60 82 L72 104" stroke="${pal.f}" stroke-width="9" stroke-linecap="round" fill="none"/>
      </svg>
      <div class="big">Turno de ${name}</div>
      <p>${esc(msg)}</p>
      <button class="go" data-act="curtain-go">Toca cuando estés listo</button>
      <span class="small" style="color:#e6ecff">Modo Local · sin reloj</span>`;
    c.classList.remove('hidden');
    this.stage.clearOverlays();
    lv.planSide = side;
    (c.querySelector('.go') as HTMLElement)?.focus();
  }

  private plan() {
    const lv = this.live!;
    this.setScreen('plan');
    this.el.curtain.classList.add('hidden');
    const side = lv.planSide;
    this.stage.setMirror(lv.mode === 'local' && side === 1);
    lv.edit = currentMove(lv.match, side);
    lv.sel = null;
    const rs = lv.match.rs;
    const w = widthForTurn(rs.turn);
    this.stage.showState(rs, w);
    this.tatamiLabel(w, w < rs.width);
    this.hud([rs.fighters[0].points, rs.fighters[1].points], { left: this.stage.mirror ? 1 : 0 });
    if (lv.mode === 'practica' && lv.aiDone?.line) this.bubble(lv.aiDone.line);
    if (lv.mode === 'local') this.bubble(null);
    this.renderPlan();
    this.ghost();
    if (this.pendingTip) { this.showTip(this.pendingTip); this.pendingTip = null; }
  }

  private planGuided(): boolean {
    const lv = this.live!;
    return lv.guided && lv.match.history.length === 0 && lv.mode === 'practica';
  }

  private renderPlan() {
    const lv = this.live!;
    const side = lv.planSide;
    const f = lv.match.rs.fighters[side];
    const prev = f.modes;
    const guided = this.planGuided();
    const nC = changedJoints(prev, lv.edit).length + (lv.edit.grips[0] !== f.grips[0] ? 1 : 0) + (lv.edit.grips[1] !== f.grips[1] ? 1 : 0);
    const jb = (j: number, cls: string) => {
      const m = lv.edit.joints[j];
      const md = MODE[m];
      const cut = gone(f, JOINTS[j].child);
      const dim = guided && j !== 5;
      const glow = guided && j === 5 && m !== 'c';
      const name = j === 0 ? 'Cintura' : JOINTS[j].short;
      const aria = `${j === 0 ? 'Cintura' : `${name} ${JOINTS[j].i === 0 ? 'adelante' : 'atrás'}`}: ${cut ? 'arrancado' : md.word}`;
      const classes = ['jb', cls, dim ? 'dim' : '', glow ? 'glow' : '', m !== prev[j] ? 'changed' : ''].join(' ');
      if (j === 0) {
        return `<button class="${classes}" style="border-color:${md.col}" data-act="sel" data-j="0" aria-label="${aria}" ${cut || dim ? 'disabled' : ''}>
          <b>Cintura</b>${iconSvg(md.icon, md.col, md.filled, 18)}</button>`;
      }
      return `<button class="${classes}" style="border-color:${cut ? '#555' : md.col}" data-act="sel" data-j="${j}" aria-label="${aria}" ${cut || dim ? 'disabled' : ''}>
        ${iconSvg(md.icon, md.col, md.filled)}<span class="nm"><b>${name}</b><span style="color:${md.col}">${cut ? 'Arrancado' : md.word}</span></span></button>`;
    };
    const gb = (h: 0 | 1, cls: string) => {
      const on = lv.edit.grips[h];
      const col = on ? '#ffd84a' : '#8d7bb0';
      const cut = gone(f, h === 0 ? P.faF : P.faB);
      const held = !!f.links[h];
      return `<button class="jb ${cls} ${guided ? 'dim' : ''} ${on !== f.grips[h] ? 'changed' : ''}" style="border-color:${col}" data-act="grip" data-h="${h}"
        aria-pressed="${on}" aria-label="Agarre mano ${h === 0 ? 'adelante' : 'atrás'}: ${on ? 'activo' : 'suelto'}" ${guided || cut ? 'disabled' : ''}>
        ${iconSvg(ICON_GRIP, col, on)}<span class="nm"><b>Agarre</b><span style="color:${col}">${cut ? 'Sin mano' : on ? (held ? 'Sujetando' : 'Activo') : 'Suelto'}</span></span></button>`;
    };
    const dotCol = (j: number) => MODE[lv.edit.joints[j]].col;
    const sil = `<svg width="82" height="196" viewBox="0 0 82 196" aria-hidden="true">
      <circle cx="41" cy="20" r="13" fill="#3a2756"/><rect x="26" y="38" width="30" height="58" rx="12" fill="#3a2756"/>
      <path d="M28 44 L12 82 L10 116 M54 44 L70 82 L72 116" stroke="#3a2756" stroke-width="9" stroke-linecap="round" fill="none"/>
      <path d="M33 96 L30 146 L30 186 M49 96 L52 146 L52 186" stroke="#3a2756" stroke-width="11" stroke-linecap="round" fill="none"/>
      <circle cx="41" cy="88" r="5" fill="${dotCol(0)}"/>
      ${([[2, 28, 44], [1, 54, 44], [4, 12, 82], [3, 70, 82], [6, 33, 98], [5, 49, 98], [8, 30, 146], [7, 52, 146]] as const)
        .map(([j, x, y]) => `<circle cx="${x}" cy="${y}" r="4" fill="${dotCol(j)}"/>`).join('')}
    </svg>`;
    const commitCls = side === 0 ? 'btn-big' : 'btn-big blue';
    const coach = guided
      ? `<div class="coach" role="status">${lv.edit.joints[5] === 'c'
        ? 'El fantasma muestra cómo terminarías. Ahora toca Comprometer.'
        : 'Primera pelea: contrae la cadera delantera, que brilla, y mira qué pasa.'}</div>`
      : `<div class="plan-head"><b>${lv.mode === 'local' ? sideName(side) + ' · ' : 'Tu jugada · '}${nC === 1 ? '1 cambio' : `${nC} cambios`}</b>
          <button class="btn" data-act="ghost" aria-pressed="${this.ghostOn}">${this.ghostOn ? 'Fantasma: sí' : 'Fantasma: no'}</button></div>`;
    let cross = '';
    if (lv.sel !== null) {
      const j = lv.sel;
      const up = clockwiseMode(j), dn = counterClockwiseMode(j);
      const cur = lv.edit.joints[j];
      const name = j === 0 ? 'Cintura' : JOINTS[j].short;
      const sideW = j === 0 ? 'centro' : JOINTS[j].i === 0 ? 'adelante' : 'atrás';
      const cb = (mode: Mode, k: string, icon: string, box: number, size: number) =>
        `<button class="cb" data-act="mode" data-m="${mode}" style="border-color:${MODE[mode].col}" aria-pressed="${cur === mode}" aria-label="${k ? k + ': ' : ''}${MODE[mode].word}">
          ${icon === MODE[mode].icon ? iconSvg(icon, MODE[mode].col, MODE[mode].filled, 24) : `<svg width="${size}" height="${size}" viewBox="0 0 ${box} ${box}" aria-hidden="true"><path d="${icon}" fill="none" stroke="${MODE[mode].col}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`}
          ${k ? `<span class="k">${k}</span>` : ''}<b style="color:${MODE[mode].col}">${MODE[mode].word}</b></button>`;
      cross = `<div class="cross" role="dialog" aria-label="Estado de ${name} ${sideW}">
        <span class="muted" style="font-size:14px;text-align:center">Arriba y abajo giran ${j === 0 ? 'la cintura' : `${name.toLowerCase()} ${sideW}`} como marca la flecha</span>
        <div class="grid">
          <span></span>${cb(up, 'Horario', ICON_CW, 24, 28)}<span></span>
          ${cb('h', '', MODE.h.icon, 20, 24)}
          <button class="center" data-act="close" aria-label="Cerrar"><b>${name}</b><span class="small">${sideW}</span></button>
          ${cb('r', '', MODE.r.icon, 20, 24)}
          <span></span>${cb(dn, 'Antihorario', ICON_CCW, 24, 28)}<span></span>
        </div>
        <span class="small">Toca el centro para cerrar</span></div>`;
    }
    const p = this.el.panel;
    p.className = 'panel';
    p.innerHTML = `${coach}
      <div class="pgrid">
        <div class="pcol"><span class="plabel">Atrás (tono oscuro)</span>${BACK_COL.map(j => jb(j, 'back')).join('')}${gb(1, 'back')}</div>
        <div class="pcol" style="align-items:stretch"><span class="plabel">Centro</span>${jb(0, 'waist')}${sil}</div>
        <div class="pcol"><span class="plabel">Adelante (tono claro)</span>${FRONT_COL.map(j => jb(j, 'front')).join('')}${gb(0, 'front')}</div>
      </div>
      <div class="row2">
        <button class="btn" data-act="all" data-m="h" ${guided ? 'disabled' : ''}>Todo mantener</button>
        <button class="btn" data-act="all" data-m="r" ${guided ? 'disabled' : ''}>Todo relajar</button>
      </div>
      <button class="${commitCls}" data-act="commit">Comprometer</button>
      ${cross}`;
    // canvas overlays: own joint states, selection, guided glow
    this.stage.scene.dots = { side, modes: lv.edit.joints };
    this.stage.scene.highlight = lv.sel !== null ? { side, joint: lv.sel, kind: 'sel' }
      : guided && lv.edit.joints[5] !== 'c' ? { side, joint: 5, kind: 'glow' } : null;
    if (lv.sel !== null) (p.querySelector('.cross .cb[aria-pressed="true"]') as HTMLElement | null ?? p.querySelector('.cross .center') as HTMLElement)?.focus();
  }

  private ghost() {
    const lv = this.live;
    clearTimeout(this.ghostTimer);
    if (!lv || this.screen !== 'plan') return;
    if (!this.ghostOn && !this.planGuided()) { this.stage.scene.ghost = null; return; }
    const side = lv.planSide, match = lv.match, move = cloneMove(lv.edit);
    this.ghostTimer = window.setTimeout(() => {
      requestGhost(match, side, move).then((g: GhostResult | null) => {
        if (!g || this.live !== lv || this.screen !== 'plan' || lv.planSide !== side) return;
        if (!this.ghostOn && !this.planGuided()) return;
        this.stage.scene.ghost = { side, poses: g.poses, grips: g.grips };
      }).catch(err => console.warn('fantasma', err));
    }, 90);
  }

  private async commit() {
    const lv = this.live!;
    lv.plans[lv.planSide] = cloneMove(lv.edit);
    lv.sel = null;
    if (this.planGuided()) savePrefs({ visited: true });
    this.stage.clearOverlays();
    if (lv.mode === 'local') {
      if (lv.planSide === 0) { this.curtain(1); return; }
      this.reveal();
      return;
    }
    // Práctica: wait for the AI
    const token = this.flowToken;
    let move: Move;
    if (lv.aiDone) move = lv.aiDone.move;
    else {
      const p = this.el.panel;
      p.querySelectorAll('button').forEach(b => ((b as HTMLButtonElement).disabled = true));
      const slow = setTimeout(() => {
        if (token !== this.flowToken) return;
        this.bubble('pensando…');
        this.setPill('Azul está pensando…', '#cbbbe8');
      }, 250);
      try { move = (await lv.ai!).move; } catch { move = currentMove(lv.match, 1); }
      clearTimeout(slow);
      if (token !== this.flowToken || this.live !== lv) return;
    }
    lv.plans[1] = move;
    this.reveal();
  }

  private reveal() {
    const lv = this.live!;
    this.setScreen('reveal');
    this.el.curtain.classList.add('hidden');
    this.stage.setMirror(false);
    const rs = lv.match.rs;
    this.stage.showState(rs, widthForTurn(rs.turn));
    this.hud([rs.fighters[0].points, rs.fighters[1].points]);
    this.bubble(null);
    const moves = lv.plans as [Move, Move];
    const arrows = ([0, 1] as Side[]).flatMap(s => changedJoints(rs.fighters[s].modes, moves[s]).map(j => ({ side: s, joint: j, mode: moves[s].joints[j] })));
    this.stage.setArrows(arrows, 0);
    this.setPill('Revelación · 1 s');
    const chips = (s: Side) => {
      const f = rs.fighters[s];
      const items = changedJoints(f.modes, moves[s]).map(j => {
        const md = MODE[moves[s].joints[j]];
        return `<span class="rchip">${iconSvg(md.icon, md.col, md.filled, 18)}${esc(jointName(j))} · ${md.word.toLowerCase()}</span>`;
      });
      for (const h of [0, 1] as const) if (moves[s].grips[h] !== f.grips[h]) {
        items.push(`<span class="rchip">${iconSvg(ICON_GRIP, '#ffd84a', moves[s].grips[h], 18)}Agarre ${h === 0 ? 'del.' : 'tras.'} · ${moves[s].grips[h] ? 'activo' : 'suelto'}</span>`);
      }
      if (!items.length) items.push(`<span class="rchip">${iconSvg(MODE.h.icon, MODE.h.col, true, 18)}Sin cambios</span>`);
      return items.join('');
    };
    const p = this.el.panel;
    p.className = 'panel pad';
    p.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:2px"><span class="h2" style="font-size:24px">Revelación</span>
      <span class="muted">Ambos comprometieron. Las flechas muestran lo que cambió cada quien.</span></div>
      <div class="cols2"><div class="rcol red"><b>Rojo</b>${chips(0)}</div><div class="rcol blue"><b>Azul</b>${chips(1)}</div></div>
      <div class="legend"><span style="color:#ff8a3d">▶◀ Contraer</span><span style="color:#4cc3ff">◀▶ Extender</span><span>■ Mantener</span><span style="color:#b49be6">∿ Relajar</span></div>
      <button class="btn-big gold mt-auto" data-act="resolve">Resolver · 1 s de física</button>`;
    const token = this.flowToken;
    const t0 = performance.now();
    const grow = () => {
      if (token !== this.flowToken || this.screen !== 'reveal') return;
      const u = Math.min(1, (performance.now() - t0) / 450);
      this.stage.scene.arrowT = reducedMotion() ? 1 : u;
      if (u < 1) requestAnimationFrame(grow);
    };
    requestAnimationFrame(grow);
    setTimeout(() => { if (token === this.flowToken && this.screen === 'reveal') this.resolveNow(); }, 1300);
  }

  private resolveNow() {
    const lv = this.live;
    if (!lv || this.screen !== 'reveal') return;
    const moves = [cloneMove(lv.plans[0]!), cloneMove(lv.plans[1]!)] as [Move, Move];
    const pre = lv.match;
    const out = resolveTurn(pre, moves, { record: true });
    lv.last = { pre, out, moves };
    lv.shownEvents = [];
    lv.resolved = false;
    this.flowToken++;
    this.setScreen('resolve');
    this.stage.setArrows(undefined);
    const p = this.el.panel;
    p.className = 'panel pad';
    p.innerHTML = `<span class="h2">Qué pasó en este turno</span>
      <div class="evs" id="evs" aria-live="polite"></div>
      <div class="row2 mt-auto"><button class="btn" data-act="again" disabled>Ver otra vez</button>
      <button class="btn-big" data-act="next" disabled style="font-size:18px">Siguiente</button></div>`;
    for (const e of out.events) {
      if (e.t === 'hit') lv.stats.hits[e.scorer]++;
      if (e.t === 'dismember') lv.stats.dism[(1 - e.side) as Side]++;
    }
    this.animateTurn(lv.last, 1, true);
  }

  /** Play a resolved turn; updates HUD points and the event list as it goes. */
  private animateTurn(tp: TurnPlay, speed: number, first: boolean) {
    const lv = this.live!;
    const token = this.flowToken;
    const pts: [number, number] = [tp.pre.rs.fighters[0].points, tp.pre.rs.fighters[1].points];
    this.hud(pts);
    const list = this.el.panel.querySelector('#evs') as HTMLElement | null;
    if (list) list.innerHTML = '';
    const tips: TipKey[] = [];
    const roundEv = tp.out.events.find(e => e.t === 'round');
    const shrink = tp.out.events.find(e => e.t === 'shrink');
    this.tatamiLabel(shrink && shrink.t === 'shrink' ? shrink.width : tp.pre.rs.width, !!shrink);
    let stepShown = 0;
    const pillTimer = setInterval(() => {
      if (token !== this.flowToken) { clearInterval(pillTimer); return; }
      if (stepShown < 60) stepShown = Math.min(60, stepShown + Math.max(1, Math.round(speed * 2)));
    }, 1000 / 30);
    this.setPill(speed < 1 ? 'Repetición · cámara lenta' : 'Física · 1 s', speed < 1 ? '#ffd27a' : '#4cc3ff');
    this.stage.playTurn(tp.pre.rs, tp.out, tp.moves, speed, e => {
      if (token !== this.flowToken) return;
      if (e.t === 'hit') { pts[e.scorer] += e.points; this.bumpPoints(e.scorer, pts[e.scorer]); if (first) tips.push('hit'); }
      if (e.t === 'dismember') { pts[(1 - e.side) as Side] += 50; this.bumpPoints((1 - e.side) as Side, pts[(1 - e.side) as Side]); if (first) tips.push('dismember'); }
      if (e.t === 'grip' && first) tips.push('grip');
      if (e.t === 'fall' && first) tips.push('fall');
      if (e.t === 'out' && first) tips.push('out');
      const d = describeEvent(e);
      if (d && list) {
        const row = document.createElement('div');
        row.className = 'ev';
        row.innerHTML = `<span class="st">${e.step ? `Paso ${e.step}` : 'Inicio'}</span><span class="d">${esc(d.text)}</span><span class="p" style="color:${d.side !== undefined ? SIDE_PAL[d.side].text : '#ffd27a'}">${d.points ? '+' + d.points : ''}</span>`;
        list.appendChild(row);
        list.scrollTop = list.scrollHeight;
      }
    }).then(() => {
      clearInterval(pillTimer);
      if (token !== this.flowToken || this.live !== lv) return;
      if (first) {
        for (const k of tips) this.tipOnce(k);
        if (this.pendingTip && !roundEv) { this.showTip(this.pendingTip); this.pendingTip = null; }
      }
      if (list && !list.children.length) list.innerHTML = `<div class="ev"><span class="d">Nadie conectó. Todo sigue en pie.</span></div>`;
      if (roundEv && roundEv.t === 'round') {
        if (first) this.roundEnd(roundEv.result, tp);
        else this.setPill(null);
        return;
      }
      this.setPill(null);
      this.el.panel.querySelectorAll('[data-act="again"],[data-act="next"]').forEach(b => ((b as HTMLButtonElement).disabled = false));
      (this.el.panel.querySelector('[data-act="next"]') as HTMLElement | null)?.focus();
    });
  }

  private roundEnd(r: RoundResult, tp: TurnPlay) {
    const lv = this.live!;
    this.setScreen('round');
    const m = tp.out.match;
    const finalPts: [number, number] = [tp.pre.rs.fighters[0].points, tp.pre.rs.fighters[1].points];
    for (const e of tp.out.events) {
      if (e.t === 'hit') finalPts[e.scorer] += e.points;
      if (e.t === 'dismember') finalPts[(1 - e.side) as Side] += 50;
    }
    this.hud(finalPts, { mid: `Round ${tp.pre.round} · ${m.wins[0]}–${m.wins[1]}`, sub: 'Fin del round' });
    const winCol = r.replay ? '#ffd27a' : SIDE_PAL[r.winner].text;
    this.banner(roundTitle(r), `${r.detail} · turno ${Math.min(r.turn, 7)}, paso ${r.step}`, r.reason === 'puntos' || r.reason === 'centro' ? winCol : '#ffd27a');
    const over = m.winner !== null;
    const sentence = r.replay
      ? 'Empate en todo: el round se repite con guardias nuevas.'
      : `${sideName(r.winner)} gana el round ${tp.pre.round} por <b>${REASON_WORD[r.reason] ?? r.reason}</b> en el ${r.turn > TURNS_PER_ROUND ? 'turno de muerte súbita' : `turno ${r.turn}`}.${r.reason === 'caida' ? ' Arrodillarse no cuenta; sentarse, sí.' : ''}`;
    const p = this.el.panel;
    p.className = 'panel pad';
    p.innerHTML = `
      <div class="score"><span class="n" style="color:#ff6a57">${m.wins[0]}</span><span>Rounds<br>mejor de 3</span><span class="n" style="color:#5aa2ff">${m.wins[1]}</span></div>
      <span class="muted" style="font-size:16px;line-height:1.4;color:#eadcff">${sentence}</span>
      <div class="stats"><span>Golpes<br><b>${lv.stats.hits[0] + lv.stats.hits[1]}</b></span><span>Puntos<br><b>${finalPts[0]} – ${finalPts[1]}</b></span><span>Arrancadas<br><b>${lv.stats.dism[0] + lv.stats.dism[1]}</b></span></div>
      <button class="btn outline-gold" data-act="slowmo">Ver repetición en cámara lenta</button>
      <button class="btn-big mt-auto" data-act="next-round">${over ? 'Ver resultado' : r.replay ? 'Repetir round' : `Round ${m.round}`}</button>`;
    // the decisive last second, once, in slow motion (normal speed with reduced motion)
    const token = this.flowToken;
    setTimeout(() => { if (token === this.flowToken && this.screen === 'round') this.slowmo(tp); }, 700);
  }

  private slowmo(tp: TurnPlay) {
    if (this.stage.playing) return;
    const token = this.flowToken;
    const rm = reducedMotion();
    this.setPill(rm ? 'Repetición' : 'Repetición · cámara lenta', '#ffd27a');
    this.stage.playTurn(tp.pre.rs, tp.out, tp.moves, rm ? 1 : 0.3).then(() => { if (token === this.flowToken) this.setPill(null); });
  }

  private nextRound() {
    const lv = this.live!;
    const tp = lv.last!;
    lv.match = tp.out.match;
    lv.stats = { hits: [0, 0], dism: [0, 0] };
    if (lv.match.winner !== null) { this.matchEnd(); return; }
    this.stage.clearEffects();
    this.beginTurn();
  }

  private replayCode(m: MatchState): string {
    return encodeReplay({ v: m.version, seed: m.seed, moves: m.history.map(h => h.moves), hashes: m.history.map(h => h.hash) });
  }

  private matchEnd() {
    const lv = this.live!;
    this.flowToken++;
    this.setScreen('end');
    const m = lv.match;
    const w = m.winner!;
    const lastR = m.rounds[m.rounds.length - 1];
    const code = this.replayCode(m);
    savePrefs({ lastReplay: code });
    const tpl = lv.last!;
    const fp: [number, number] = [tpl.pre.rs.fighters[0].points, tpl.pre.rs.fighters[1].points];
    for (const e of tpl.out.events) {
      if (e.t === 'hit') fp[e.scorer] += e.points;
      if (e.t === 'dismember') fp[(1 - e.side) as Side] += 50;
    }
    this.hud(fp, { mid: `Final · ${m.wins[0]}–${m.wins[1]}`, sub: `${m.rounds.length} rounds` });
    const title = lv.mode === 'practica' ? (w === 0 ? '¡Ganaste!' : 'Gana Azul') : `${sideName(w)} gana`;
    this.banner(title, `${m.wins[0]} – ${m.wins[1]} · ${lastR.detail} en el turno ${Math.min(lastR.turn, 7)}`, SIDE_PAL[w].text);
    const line = lv.mode === 'practica'
      ? `<div class="card" style="background:#1a2546;color:#cfe0ff">IA ${diffWord(lv.cfg.difficulty)}: «${esc(lv.lastLine ?? (w === 0 ? 'Bien jugado. La próxima no te dejo.' : 'La próxima te saco yo del tatami.'))}»</div>` : '';
    const p = this.el.panel;
    p.className = 'panel pad';
    p.innerHTML = `
      <div class="card"><b style="font-size:16px">Replay de la partida</b>
        <span class="small">${m.history.length} turnos · ${m.rounds.length} rounds · se puede re-simular y verificar</span>
        <input class="code" id="code" readonly value="${code}" aria-label="Código de replay"/></div>
      <div class="row2"><button class="btn outline-gold" data-act="copy">Copiar código de replay</button><button class="btn" style="min-height:50px;border-radius:14px;font-size:15px" data-act="view-replay">Ver replay</button></div>
      ${line}
      <button class="btn-big mt-auto" data-act="rematch" style="min-height:60px;font-size:22px">Revancha</button>
      <button class="btn ghosty" data-act="home">Volver al inicio</button>`;
  }

  private async copy(text: string) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch { /* fall back */ }
    if (!ok) {
      const i = this.el.panel.querySelector('#code') as HTMLInputElement | null;
      if (i) { i.select(); try { ok = document.execCommand('copy'); } catch { ok = false; } }
    }
    const b = this.el.panel.querySelector('[data-act="copy"]') as HTMLElement | null;
    if (b) b.textContent = ok ? '¡Copiado!' : 'Selecciona y copia el código';
  }

  private askExit() {
    const s = this.el.sheet;
    s.innerHTML = `<div class="card" role="dialog" aria-label="Salir"><b class="t" style="font-size:17px">¿Salir de ${this.replay ? 'este replay' : 'la partida'}?</b>
      <button class="btn-big" data-act="sheet-home">Volver al inicio</button><button class="btn" data-act="sheet-close">Seguir</button></div>`;
    s.classList.remove('hidden');
  }

  // ------------------------------------------------------------ replays

  private replayLoad(err = '') {
    this.flowToken++;
    this.live = null; this.replay = null;
    this.setScreen('replayLoad');
    this.el['app-root'].classList.add('home');
    this.el.title.classList.remove('hidden');
    this.el.hud.classList.add('hidden');
    this.stage.setMirror(false);
    this.stage.resize();
    const last = prefs().lastReplay;
    const p = this.el.panel;
    p.className = 'panel pad';
    p.innerHTML = `<span class="h2">Replays</span>
      <label class="muted" for="rcode">Pega un código de replay</label>
      <textarea class="code" id="rcode" placeholder="Código de replay" spellcheck="false" autocapitalize="off"></textarea>
      ${err ? `<span class="err" role="alert">${esc(err)}</span>` : ''}
      <button class="btn-big" data-act="load-code">Cargar replay</button>
      ${last ? '<button class="btn" data-act="load-last">Última partida</button>' : ''}
      <button class="btn ghosty mt-auto" data-act="home">Volver</button>`;
  }

  loadReplay(code: string) {
    let data: ReplayData;
    try { data = decodeReplay(code); } catch (e) { this.replayLoad((e as Error).message); return; }
    this.live = null;
    const turns: TurnPlay[] = [];
    let m = newMatch(data.seed);
    let ok = true, verified = '';
    try {
      for (let i = 0; i < data.moves.length; i++) {
        if (m.winner !== null) { ok = false; verified = `Sobran jugadas después del turno ${i}`; break; }
        const out = resolveTurn(m, data.moves[i], { record: true });
        turns.push({ pre: m, out, moves: data.moves[i] });
        const h = out.match.history[out.match.history.length - 1].hash;
        if (data.hashes && data.hashes[i] !== h) { ok = false; verified = `No coincide desde el turno ${i + 1}: la física dio otro resultado`; m = out.match; break; }
        m = out.match;
      }
    } catch (e) { ok = false; verified = 'El replay no se pudo simular: ' + (e as Error).message; }
    if (!turns.length) { this.replayLoad(verified || 'El replay no tiene turnos'); return; }
    if (ok) verified = data.hashes ? `Verificado: ${turns.length} turnos coinciden` : `${turns.length} turnos re-simulados (sin hashes para verificar)`;
    if (data.v !== RULES_VERSION) verified += ` · reglas ${data.v}, este cliente usa ${RULES_VERSION}`;
    this.replay = { data, turns, idx: 0, playing: false, token: 0, verified, ok, speed: 1 };
    this.setScreen('replay');
    this.renderReplay();
    this.replayShowTurn(0);
    this.replayPlay();
  }

  private renderReplay() {
    const r = this.replay!;
    const p = this.el.panel;
    p.className = 'panel pad';
    p.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><span class="h2" style="font-size:20px">Replay</span>
      <span class="${r.ok ? 'ok' : 'err'}" role="status">${r.ok ? '✓ ' : '⚠ '}${esc(r.verified)}</span></div>
      <div class="evs" id="evs" aria-live="polite"></div>
      <div class="ctrl mt-auto">
        <button class="btn" data-act="r-prev" aria-label="Turno anterior">⏮</button>
        <button class="btn" data-act="r-play" aria-label="${r.playing ? 'Pausa' : 'Reproducir'}">${r.playing ? '⏸' : '▶'}</button>
        <button class="btn" data-act="r-next" aria-label="Turno siguiente">⏭</button>
        <button class="btn" data-act="r-speed" aria-label="Velocidad">${r.speed === 1 ? '1×' : '½×'}</button>
      </div>
      <button class="btn ghosty" data-act="home">Volver al inicio</button>`;
  }

  private replayShowTurn(i: number) {
    const r = this.replay!;
    r.idx = Math.max(0, Math.min(r.turns.length - 1, i));
    const tp = r.turns[r.idx];
    this.stage.clearOverlays();
    this.stage.showState(tp.pre.rs, widthForTurn(tp.pre.rs.turn));
    this.tatamiLabel(widthForTurn(tp.pre.rs.turn), widthForTurn(tp.pre.rs.turn) < tp.pre.rs.width);
    const rs = tp.pre.rs;
    this.stage.setArrows(([0, 1] as Side[]).flatMap(s => changedJoints(rs.fighters[s].modes, tp.moves[s]).map(j => ({ side: s, joint: j, mode: tp.moves[s].joints[j] }))), 1);
    this.hud([rs.fighters[0].points, rs.fighters[1].points]);
    this.el.banner.classList.add('hidden');
    const list = this.el.panel.querySelector('#evs') as HTMLElement | null;
    if (list) list.innerHTML = `<div class="ev"><span class="st">Turno ${rs.turn > TURNS_PER_ROUND ? 'MS' : rs.turn}</span><span class="d">Round ${tp.pre.round} · ${r.idx + 1} de ${r.turns.length}</span></div>`;
  }

  private async replayPlay() {
    const r = this.replay!;
    r.playing = true;
    this.stage.paused = false;
    const token = ++r.token;
    this.renderReplay();
    this.replayShowTurn(r.idx);
    while (this.replay === r && r.token === token && r.idx < r.turns.length) {
      const tp = r.turns[r.idx];
      this.replayShowTurn(r.idx);
      this.setPill('Revelación', '#ffd27a');
      await sleep(650 / r.speed);
      if (this.replay !== r || r.token !== token) return;
      this.stage.setArrows(undefined);
      this.setPill('Física · 1 s', '#4cc3ff');
      const list = this.el.panel.querySelector('#evs') as HTMLElement | null;
      const pts: [number, number] = [tp.pre.rs.fighters[0].points, tp.pre.rs.fighters[1].points];
      await this.stage.playTurn(tp.pre.rs, tp.out, tp.moves, r.speed, e => {
        if (e.t === 'hit') { pts[e.scorer] += e.points; this.bumpPoints(e.scorer, pts[e.scorer]); }
        if (e.t === 'dismember') { const s2 = (1 - e.side) as Side; pts[s2] += 50; this.bumpPoints(s2, pts[s2]); }
        const d = describeEvent(e);
        if (!d || !list) return;
        const row = document.createElement('div');
        row.className = 'ev';
        row.innerHTML = `<span class="st">${e.step ? `Paso ${e.step}` : 'Inicio'}</span><span class="d">${esc(d.text)}</span><span class="p">${d.points ? '+' + d.points : ''}</span>`;
        list.appendChild(row); list.scrollTop = list.scrollHeight;
      });
      if (this.replay !== r || r.token !== token) return;
      this.setPill(null);
      const re = tp.out.events.find(e => e.t === 'round');
      if (re && re.t === 'round') {
        this.banner(roundTitle(re.result), re.result.detail);
        await sleep(1600);
        if (this.replay !== r || r.token !== token) return;
      } else await sleep(300);
      if (r.idx >= r.turns.length - 1) break;
      r.idx++;
    }
    if (this.replay === r && r.token === token) {
      r.playing = false;
      const fm = r.turns[r.turns.length - 1].out.match;
      if (fm.winner !== null) this.banner(`${sideName(fm.winner)} gana`, `${fm.wins[0]} – ${fm.wins[1]} · fin del replay`, SIDE_PAL[fm.winner].text);
      this.renderReplay();
    }
  }

  private replayPause() {
    const r = this.replay!;
    r.playing = false;
    r.token++;
    this.stage.finishNow();
    this.setPill(null);
    this.renderReplay();
    this.replayShowTurn(r.idx);
  }

  // ------------------------------------------------------------ input

  private onClick(ev: Event) {
    const t = (ev.target as HTMLElement).closest('[data-act]') as HTMLElement | null;
    if (!t || (t as HTMLButtonElement).disabled) return;
    const act = t.dataset.act!;
    const lv = this.live;
    switch (act) {
      case 'home': this.home(); break;
      case 'play':
        if (!prefs().visited) this.startMatch('practica', { difficulty: 'facil', personality: 'equilibrado' }, true);
        else this.setup();
        break;
      case 'diff': savePrefs({ difficulty: t.dataset.v as Difficulty }); this.setup(); break;
      case 'pers': savePrefs({ personality: t.dataset.v as Personality }); this.setup(); break;
      case 'start-practica': this.startMatch('practica', { difficulty: prefs().difficulty, personality: prefs().personality }, false); break;
      case 'local': this.startMatch('local', { difficulty: 'facil', personality: 'equilibrado' }, false); break;
      case 'replays': this.replayLoad(); break;
      case 'curtain-go': this.plan(); break;
      case 'sel':
        if (!lv) break;
        lv.sel = Number(t.dataset.j);
        this.renderPlan();
        break;
      case 'close': if (lv) { lv.sel = null; this.renderPlan(); } break;
      case 'mode':
        if (!lv || lv.sel === null) break;
        lv.edit.joints[lv.sel] = t.dataset.m as Mode;
        lv.sel = null;
        this.renderPlan(); this.ghost();
        break;
      case 'grip': if (lv) { const h = Number(t.dataset.h) as 0 | 1; lv.edit.grips[h] = !lv.edit.grips[h]; this.renderPlan(); this.ghost(); } break;
      case 'all': if (lv) { const f = lv.match.rs.fighters[lv.planSide]; lv.edit.joints = lv.edit.joints.map((_, j) => (gone(f, JOINTS[j].child) ? lv.edit.joints[j] : t.dataset.m as Mode)); this.renderPlan(); this.ghost(); } break;
      case 'ghost':
        this.ghostOn = !this.ghostOn; savePrefs({ ghost: this.ghostOn });
        if (!this.ghostOn) this.stage.scene.ghost = null;
        this.renderPlan(); this.ghost();
        break;
      case 'commit': void this.commit(); break;
      case 'resolve': this.resolveNow(); break;
      case 'again': if (lv?.last && !this.stage.playing) { this.el.panel.querySelectorAll('[data-act="again"],[data-act="next"]').forEach(b => ((b as HTMLButtonElement).disabled = true)); this.animateTurn(lv.last, 1, false); } break;
      case 'next': if (lv?.last) { lv.match = lv.last.out.match; this.stage.clearEffects(); this.beginTurn(); } break;
      case 'slowmo': if (lv?.last) this.slowmo(lv.last); break;
      case 'next-round': this.stage.finishNow(); this.nextRound(); break;
      case 'rematch': if (lv) this.startMatch(lv.mode, lv.cfg, false); break;
      case 'copy': if (lv) void this.copy(this.replayCode(lv.match)); break;
      case 'view-replay': if (lv) this.loadReplay(this.replayCode(lv.match)); break;
      case 'load-code': this.loadReplay((this.el.panel.querySelector('#rcode') as HTMLTextAreaElement).value); break;
      case 'load-last': { const c = prefs().lastReplay; if (c) this.loadReplay(c); break; }
      case 'r-play': if (this.replay) { if (this.replay.playing) this.replayPause(); else { if (this.replay.idx >= this.replay.turns.length - 1 && !this.stage.playing) this.replay.idx = 0; void this.replayPlay(); } } break;
      case 'r-prev': case 'r-next': {
        const r = this.replay; if (!r) break;
        const wasPlaying = r.playing;
        r.token++; r.playing = false; this.stage.finishNow(); this.setPill(null);
        const i = r.idx + (act === 'r-next' ? 1 : -1);
        r.idx = Math.max(0, Math.min(r.turns.length - 1, i));
        if (wasPlaying) void this.replayPlay(); else { this.renderReplay(); this.replayShowTurn(r.idx); }
        break;
      }
      case 'r-speed': if (this.replay) { this.replay.speed = this.replay.speed === 1 ? 0.5 : 1; const b = t; b.textContent = this.replay.speed === 1 ? '1×' : '½×'; } break;
      case 'sheet-close': this.el.sheet.classList.add('hidden'); break;
      case 'sheet-home': this.el.sheet.classList.add('hidden'); this.el.curtain.classList.add('hidden'); this.stage.finishNow(); this.home(); break;
    }
  }
}
