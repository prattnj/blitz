import type { Db } from './db.ts';

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

interface Entry {
  value: unknown;
  fetchedAt: number;
  expiresAt: number;
}

interface Options<T> {
  ttl: number | ((value: T) => number);
  /** How old an entry may be and still be served when its refresh fails. */
  maxStale?: number;
}

const MEMORY_ENTRIES = 300;

/** SQLite-backed cache with an in-memory layer and de-duplicated refreshes. */
export class Cache {
  private memory = new Map<string, Entry>();
  private inflight = new Map<string, Promise<unknown>>();
  private db: Db;
  private now: () => number;

  constructor(db: Db, now: () => number) {
    this.db = db;
    this.now = now;
  }

  async get<T>(key: string, load: () => Promise<T>, { ttl, maxStale = 3 * DAY }: Options<T>): Promise<T> {
    const entry = this.read(key);
    if (entry && entry.expiresAt > this.now()) return entry.value as T;

    let pending = this.inflight.get(key) as Promise<T> | undefined;
    if (!pending) {
      pending = load()
        .then((value) => {
          this.write(key, value, typeof ttl === 'function' ? ttl(value) : ttl);
          return value;
        })
        .finally(() => this.inflight.delete(key));
      this.inflight.set(key, pending);
    }
    try {
      return await pending;
    } catch (error) {
      if (entry && this.now() - entry.fetchedAt < maxStale) return entry.value as T;
      throw error;
    }
  }

  prune(): void {
    this.db.prepare('DELETE FROM cache WHERE expires_at < ?').run(this.now() - 7 * DAY);
  }

  private read(key: string): Entry | null {
    const hit = this.memory.get(key);
    if (hit) return hit;
    const row = this.db.prepare('SELECT value, fetched_at, expires_at FROM cache WHERE key = ?').get(key) as
      | { value: string; fetched_at: number; expires_at: number }
      | undefined;
    if (!row) return null;
    const entry = { value: JSON.parse(row.value), fetchedAt: row.fetched_at, expiresAt: row.expires_at };
    this.remember(key, entry);
    return entry;
  }

  private write(key: string, value: unknown, ttl: number): void {
    const fetchedAt = this.now();
    const entry = { value, fetchedAt, expiresAt: fetchedAt + ttl };
    this.remember(key, entry);
    this.db
      .prepare('INSERT OR REPLACE INTO cache (key, value, fetched_at, expires_at) VALUES (?, ?, ?, ?)')
      .run(key, JSON.stringify(value), entry.fetchedAt, entry.expiresAt);
  }

  private remember(key: string, entry: Entry): void {
    this.memory.delete(key);
    this.memory.set(key, entry);
    if (this.memory.size > MEMORY_ENTRIES) this.memory.delete(this.memory.keys().next().value!);
  }
}
