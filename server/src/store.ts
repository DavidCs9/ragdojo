import type { Room } from './types';

/**
 * Persistence of rooms. Implementations must be strongly consistent per room
 * and make `create` and `put` atomic and conditional.
 */
export interface RoomStore {
  /** Latest version of the room, or null. May return an expired room (TTL deletion is lazy). */
  get(code: string): Promise<Room | null>;
  /** Writes a new room unless a live one has that code. False if the code is taken. */
  create(room: Room, nowSec: number): Promise<boolean>;
  /** Writes the room only if the stored version is `expectedV`. False on conflict. */
  put(room: Room, expectedV: number): Promise<boolean>;
}

/** In-memory store for tests and local runs. Stores JSON, like the real one. */
export class MemoryStore implements RoomStore {
  readonly items = new Map<string, string>();
  writes = 0;

  async get(code: string): Promise<Room | null> {
    await tick();
    const s = this.items.get(code);
    return s ? (JSON.parse(s) as Room) : null;
  }

  async create(room: Room, nowSec: number): Promise<boolean> {
    await tick();
    const old = this.items.get(room.code);
    if (old && (JSON.parse(old) as Room).ttl >= nowSec) return false;
    this.items.set(room.code, JSON.stringify(room));
    this.writes++;
    return true;
  }

  async put(room: Room, expectedV: number): Promise<boolean> {
    await tick();
    const old = this.items.get(room.code);
    if (!old || (JSON.parse(old) as Room).v !== expectedV) return false;
    this.items.set(room.code, JSON.stringify(room));
    this.writes++;
    return true;
  }
}

const tick = () => new Promise<void>(r => setTimeout(r, 0));
