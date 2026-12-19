// Timing and limits of online rooms. All times in milliseconds.

/** Planning time per turn (spec: 12 s). */
export const PLAN_MS = 12_000;
/** Tolerance after the deadline: commits are still accepted, and the close is claimed after it. */
export const GRACE_MS = 1_000;
/** Before the first turn of a game: lets both phones show the arena. */
export const START_MS = 2_000;
/** After a turn resolves: reveal (1 s) + physics (1 s) + transition (1 s). */
export const REVEAL_MS = 3_000;
/** Extra pause when a round ends (round replay). */
export const ROUND_END_MS = 5_000;
/** Consecutive turns with no draft and no commit that count as abandonment. */
export const IDLE_TURNS_TO_ABANDON = 3;
/** A room is deleted (DynamoDB TTL) this long after its last write. */
export const ROOM_TTL_MS = 2 * 60 * 60 * 1000;
/** Minimum time between two emotes of the same player. */
export const EMOTE_GAP_MS = 800;
/** Emotes kept in the room (clients follow them by `seq`). */
export const EMOTES_KEPT = 8;
/** Allowed emotes and quick phrases (ids; the client owns the Spanish text). */
export const EMOTES = ['aplauso', 'burla', 'otra', 'bien', 'uy', 'gg'] as const;
/** Alphabet of room codes: no 0/O, 1/I/L. */
export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const CODE_LENGTH = 5;
/** Largest request body accepted. */
export const MAX_BODY = 4_096;
/** Optimistic-concurrency retries per request. */
export const MAX_RETRIES = 6;
