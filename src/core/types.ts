export type Mode = 'c' | 'e' | 'h' | 'r'; // contraer, extender, mantener, relajar
export type Side = 0 | 1; // 0 = Rojo (faces +x), 1 = Azul (faces -x)

/** One player's choice for a turn: a mode per joint and the two grip switches. */
export interface Move {
  joints: Mode[]; // JOINTS order, 9 entries
  grips: [boolean, boolean]; // front hand, back hand
}

export interface BodyState {
  x: number; y: number; a: number; vx: number; vy: number; w: number;
}

export interface GripLink {
  piece: number; // opponent piece held
  la: [number, number]; // anchor on own forearm (local)
  lb: [number, number]; // anchor on opponent piece (local)
}

export interface FighterState {
  bodies: BodyState[]; // PIECES order
  detached: boolean[]; // piece no longer attached to its parent
  modes: Mode[]; // current joint modes (persist between turns)
  grips: [boolean, boolean];
  links: (GripLink | null)[];
  gripAvg: [number, number];
  ankleRest: [number, number];
  points: number;
  guard: string;
}

export interface HitAccum {
  key: string; // "pieceA:pieceB" (Rojo piece : Azul piece)
  step: number; // steps accumulated so far
  impulse: number;
  scorer: -1 | Side;
  victim: number; // victim piece index
  x: number; y: number; // where it started
}

export type EndReason = 'caida' | 'salida' | 'ko' | 'puntos' | 'centro';

export interface RoundResult {
  winner: Side;
  reason: EndReason;
  turn: number;
  step: number;
  loserReason?: EndReason; // what happened to the loser (for ties: both)
  detail: string;
  replay?: boolean; // tie on everything: round is replayed
}

export interface RoundState {
  seed: number;
  attempt: number;
  turn: number; // 1-based turn that will be played next
  width: number; // current tatami width (m)
  fighters: [FighterState, FighterState];
  contacts: string[]; // piece pairs touching at end of last turn
  accum: HitAccum[];
  cooldown: Record<string, number>;
  result: RoundResult | null;
}

export interface TurnRecord {
  round: number;
  turn: number;
  moves: [Move, Move];
  hash: string;
}

export interface MatchState {
  version: string;
  seed: number;
  round: number; // 1-based
  wins: [number, number];
  rs: RoundState;
  history: TurnRecord[];
  rounds: RoundResult[];
  winner: Side | null;
}

export type GameEvent =
  | { t: 'hit'; step: number; scorer: Side; piece: number; victim: number; points: number; x: number; y: number; impulse: number }
  | { t: 'grip'; step: number; side: Side; hand: 0 | 1; piece: number }
  | { t: 'release'; step: number; side: Side; hand: 0 | 1; broke: boolean }
  | { t: 'dismember'; step: number; side: Side; piece: number; x: number; y: number }
  | { t: 'fall'; step: number; side: Side; piece: number }
  | { t: 'out'; step: number; side: Side; piece: number }
  | { t: 'ko'; step: number; side: Side }
  | { t: 'shrink'; step: number; width: number }
  | { t: 'round'; step: number; result: RoundResult };

/** Pose of every piece at one step, for animation and replays. */
export type Frame = Float32Array; // [side0 pieces (x,y,a)…, side1 pieces (x,y,a)…]

export interface TurnOutput {
  match: MatchState;
  events: GameEvent[];
  frames: Frame[];
  detachedAt: boolean[][]; // per side, detached flags at end (for drawing)
}
