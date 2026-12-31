import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { DAY, MINUTE } from './cache.ts';
import { kvGet, kvSet, type Db } from './db.ts';

export const COOKIE = 'blitz_session';
export const SESSION_LENGTH = 180 * DAY;
const MAX_FAILURES = 8;
const LOCKOUT = 15 * MINUTE;

/** Single shared passcode with signed, stateless session cookies. */
export class Auth {
  private secret: Buffer;
  private failures = new Map<string, { count: number; until: number }>();
  private passcode: string | null;
  private now: () => number;

  constructor(db: Db, passcode: string | null, now: () => number) {
    this.passcode = passcode;
    this.now = now;
    let seed = kvGet<string>(db, 'session-secret');
    if (!seed) {
      seed = randomBytes(32).toString('hex');
      kvSet(db, 'session-secret', seed);
    }
    // Mixing in the passcode signs everyone out when it changes.
    this.secret = createHmac('sha256', seed).update(passcode ?? '').digest();
  }

  get required(): boolean {
    return this.passcode !== null;
  }

  locked(ip: string): boolean {
    const entry = this.failures.get(ip);
    if (!entry) return false;
    if (entry.until <= this.now()) {
      this.failures.delete(ip);
      return false;
    }
    return entry.count >= MAX_FAILURES;
  }

  /** Returns a session token, or null if the passcode is wrong. */
  login(ip: string, attempt: string): string | null {
    const digest = (value: string) => createHmac('sha256', this.secret).update(value).digest();
    if (this.passcode !== null && !timingSafeEqual(digest(attempt), digest(this.passcode))) {
      const count = (this.failures.get(ip)?.count ?? 0) + 1;
      this.failures.set(ip, { count, until: this.now() + LOCKOUT });
      return null;
    }
    this.failures.delete(ip);
    const expires = String(this.now() + SESSION_LENGTH);
    return `${expires}.${this.sign(expires)}`;
  }

  valid(token: string | undefined): boolean {
    if (!this.required) return true;
    const [expires, signature] = (token ?? '').split('.');
    if (!expires || !signature || !(Number(expires) > this.now())) return false;
    const expected = Buffer.from(this.sign(expires));
    const actual = Buffer.from(signature);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }

  private sign(value: string): string {
    return createHmac('sha256', this.secret).update(`session:${value}`).digest('hex');
  }
}
