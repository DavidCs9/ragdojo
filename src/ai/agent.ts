// The contract every agent implements. A person and an agent play the same
// way: they see the match and return a Move for their side.
import type { MatchState, Move, Side } from '../core/types';

export type Difficulty = 'facil' | 'medio' | 'dificil';
export type Personality = 'equilibrado' | 'agresivo' | 'defensivo' | 'impredecible';

export interface AgentConfig {
  difficulty: Difficulty;
  personality: Personality;
}

export interface Decision {
  move: Move;
  /** A short line the rival "says" (Spanish), or null. */
  line: string | null;
  /** How many candidate moves were simulated. */
  evaluated: number;
}

/**
 * Pick a move for `side`. Must be deterministic for the same (match, side,
 * config, seed), must never see the rival's move for the current turn, and
 * must not modify `match`.
 */
export type ChooseMove = (match: MatchState, side: Side, config: AgentConfig, seed: number) => Decision;
