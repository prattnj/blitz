import type { Game, GameSide, GameState, LeagueId, QuotaStatus, StandingRow } from '../../shared/types.ts';
import { Cache, DAY, HOUR, MINUTE } from './cache.ts';
import { side, teamByName } from './catalog.ts';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import type { Http } from './http.ts';
import { LEAGUES, LEAGUE_IDS, type ApiSportsHost } from './leagues.ts';
import { EASTERN, easternDay, undecidedStart } from './time.ts';

/** API-Sports cannot answer right now, so the caller should use ESPN. */
export class SourceUnavailable extends Error {}

const HOSTS: ApiSportsHost[] = ['american-football', 'basketball', 'baseball', 'hockey'];
/** Requests held back from live polling so schedules and standings can still refresh. */
const RESERVE = 10;
const PER_MINUTE = 10;

export class ApiSports {
  private recent = new Map<string, number[]>();
  private db: Db;
  private cache: Cache;
  private http: Http;
  private config: Config;
  private now: () => number;

  constructor(deps: { db: Db; cache: Cache; http: Http; config: Config; now: () => number }) {
    this.db = deps.db;
    this.cache = deps.cache;
    this.http = deps.http;
    this.config = deps.config;
    this.now = deps.now;
  }

  /** Every game in a league's season. One request, refreshed twice a day. */
  season(league: LeagueId, season: string): Promise<Game[]> {
    const { host, apiSportsId } = LEAGUES[league];
    return this.cache.get(
      `as:season:${league}:${season}`,
      async () => {
        const path = `games?league=${apiSportsId}&season=${season}&timezone=${EASTERN}`;
        const items = await this.request(host, path, `${league} ${season}`);
        if (!items.length) {
          this.block(`${league} ${season}`, 12 * HOUR);
          throw new SourceUnavailable(`no ${league} games for ${season}`);
        }
        return items.map((item) => parseGame(league, item));
      },
      { ttl: 12 * HOUR },
    );
  }

  /** Fresh scores for one Eastern date. Leagues on the same host share the request. */
  async day(league: LeagueId, day: string): Promise<Game[]> {
    const { host } = LEAGUES[league];
    const games = await this.cache.get(
      `as:day:${host}:${day}`,
      async () => {
        if (!this.config.mock && this.remaining(host) <= RESERVE) throw new SourceUnavailable('live budget spent');
        const items = await this.request(host, `games?date=${day}&timezone=${EASTERN}`, `${host} ${day}`);
        return items.flatMap((item) => {
          const id = LEAGUE_IDS.find((l) => LEAGUES[l].host === host && LEAGUES[l].apiSportsId === item.league?.id);
          return id ? [parseGame(id, item)] : [];
        });
      },
      { ttl: (value) => this.dayTtl(host, day, value), maxStale: 0 },
    );
    return games.filter((g) => g.league === league);
  }

  standings(league: LeagueId, season: string): Promise<StandingRow[]> {
    const { host, apiSportsId } = LEAGUES[league];
    return this.cache.get(
      `as:standings:${league}:${season}`,
      async () => {
        const items = await this.request(host, `standings?league=${apiSportsId}&season=${season}`, `${league} ${season}`);
        const rows = parseStandings(league, items);
        if (!rows.length) throw new SourceUnavailable(`empty ${league} standings`);
        return rows;
      },
      { ttl: 3 * HOUR },
    );
  }

  quotas(): QuotaStatus[] {
    return HOSTS.map((host) => ({ host, used: this.used(host), limit: this.config.apiSportsDailyLimit }));
  }

  blocked(): string[] {
    const rows = this.db.prepare('SELECT key FROM blocked WHERE until > ?').all(this.now()) as { key: string }[];
    return rows.map((r) => r.key);
  }

  private dayTtl(host: ApiSportsHost, day: string, games: Game[]): number {
    const now = this.now();
    const unsettled = games.filter((g) => g.state === 'live' || g.state === 'pre');
    if (!unsettled.length) return 30 * DAY;
    if (day < easternDay(now - 36 * HOUR)) return 12 * HOUR;
    const nextStart = Math.min(...unsettled.map((g) => (g.state === 'live' ? 0 : Date.parse(g.start))));
    const remaining = this.remaining(host);
    const pace = remaining > 50 ? MINUTE : remaining > 25 ? 2 * MINUTE : 5 * MINUTE;
    return Math.min(Math.max(nextStart - now, pace), HOUR);
  }

  private async request(host: ApiSportsHost, path: string, blockKey: string): Promise<any[]> {
    if (!this.config.mock) this.guard(host, blockKey);

    this.setUsed(host, this.used(host) + 1);
    let res;
    try {
      res = await this.http(`https://v1.${host}.api-sports.io/${path}`, {
        'x-apisports-key': this.config.apiSportsKey ?? '',
      });
    } catch (error) {
      this.block(host, 5 * MINUTE);
      throw new SourceUnavailable(`API-Sports unreachable: ${(error as Error).message}`);
    }

    // Trust their counter over ours, in case the key is used elsewhere.
    const left = res.headers.get('x-ratelimit-requests-remaining');
    if (left !== null && Number.isFinite(Number(left))) {
      this.setUsed(host, Math.max(this.used(host), this.config.apiSportsDailyLimit - Number(left)));
    }

    // Errors usually arrive with a 200 status and a populated "errors" object.
    const errors: Record<string, string> = Array.isArray(res.body?.errors) ? {} : (res.body?.errors ?? {});
    if (Object.keys(errors).length) {
      const message = Object.values(errors).join(' ');
      if ('requests' in errors) this.setUsed(host, this.config.apiSportsDailyLimit);
      else if ('plan' in errors || /\bplans?\b/i.test(message)) this.block(blockKey, DAY);
      else if ('token' in errors || 'access' in errors) this.block(host, HOUR);
      console.warn(`API-Sports ${host} (${blockKey}): ${message}`);
      throw new SourceUnavailable(message);
    }
    if (res.status !== 200 || !Array.isArray(res.body?.response)) {
      this.block(host, 5 * MINUTE);
      throw new SourceUnavailable(`API-Sports returned ${res.status}`);
    }
    return res.body.response;
  }

  private guard(host: ApiSportsHost, blockKey: string): void {
    if (!this.config.apiSportsKey) throw new SourceUnavailable('no API-Sports key');
    const now = this.now();
    if (this.blocked().some((key) => key === host || key === blockKey)) throw new SourceUnavailable('blocked');
    if (this.remaining(host) <= 0) throw new SourceUnavailable('daily quota spent');
    const recent = (this.recent.get(host) ?? []).filter((t) => t > now - MINUTE);
    if (recent.length >= PER_MINUTE) throw new SourceUnavailable('per-minute limit reached');
    this.recent.set(host, [...recent, now]);
  }

  private block(key: string, duration: number): void {
    this.db.prepare('INSERT OR REPLACE INTO blocked (key, until) VALUES (?, ?)').run(key, this.now() + duration);
  }

  /** Quotas reset at 00:00 UTC. */
  private today(): string {
    return new Date(this.now()).toISOString().slice(0, 10);
  }

  private remaining(host: string): number {
    return this.config.apiSportsDailyLimit - this.used(host);
  }

  private used(host: string): number {
    const row = this.db.prepare('SELECT used FROM quota WHERE host = ? AND day = ?').get(host, this.today());
    return (row?.used as number | undefined) ?? 0;
  }

  private setUsed(host: string, used: number): void {
    this.db.prepare('INSERT OR REPLACE INTO quota (host, day, used) VALUES (?, ?, ?)').run(host, this.today(), used);
  }
}

const OFF: Record<string, string> = {
  PST: 'Postponed', POST: 'Postponed', CANC: 'Canceled', SUSP: 'Suspended', ABD: 'Abandoned', AWD: 'Awarded',
};
const FINAL: Record<string, string> = { FT: 'Final', AOT: 'Final/OT', AP: 'Final/SO', AW: 'Awarded' };
const LIVE: Record<string, string> = { HT: 'Halftime', BT: 'Break', PT: 'Shootout', INTR: 'Delayed' };

function parseStatus(league: LeagueId, status: any): { state: GameState; detail: string } {
  const short = String(status?.short ?? 'NS');
  if (short === 'NS' || short === 'TBD') return { state: 'pre', detail: '' };
  if (short in OFF) return { state: 'off', detail: OFF[short]! };
  if (short in FINAL) return { state: 'final', detail: FINAL[short]! };
  const half = LEAGUES[league].periods === 2 ? { Q1: '1st half', Q2: '2nd half' }[short] : undefined;
  const label = half ?? LIVE[short] ?? short.replace(/^IN(\d+)$/, 'Inning $1');
  return { state: 'live', detail: [label, status.timer].filter(Boolean).join(' ') };
}

const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number(v));

function trimEnd(values: (number | null)[]): (number | null)[] {
  const copy = [...values];
  while (copy.length && copy.at(-1) === null) copy.pop();
  return copy;
}

function parsePeriods(league: LeagueId, item: any, which: 'home' | 'away'): (number | null)[] {
  const { host, periods } = LEAGUES[league];
  if (host === 'hockey') {
    const p = item.periods ?? {};
    const index = which === 'home' ? 0 : 1;
    return trimEnd([p.first, p.second, p.third, p.overtime, p.penalties].map((s) => num(s?.split('-')[index])));
  }
  const s = item.scores?.[which] ?? {};
  if (host === 'baseball') {
    const innings = s.innings ?? {};
    return trimEnd([1, 2, 3, 4, 5, 6, 7, 8, 9, 'extra'].map((i) => num(innings[i])));
  }
  const quarters = [s.quarter_1, s.quarter_2, s.quarter_3, s.quarter_4].map(num);
  const regulation = periods === 2 ? quarters.filter((q) => q !== null) : quarters;
  return trimEnd([...regulation, num(s.overtime ?? s.over_time)]);
}

export function parseGame(league: LeagueId, item: any): Game {
  // American football nests game details; the other sports are flat.
  const core = item.game ?? item;
  const timestamp = Number(item.game ? core.date.timestamp : item.timestamp);
  const { state, detail } = parseStatus(league, core.status);
  const started = state === 'live' || state === 'final';
  const build = (which: 'home' | 'away'): GameSide => {
    const t = item.teams[which];
    const raw = item.scores?.[which];
    const total = num(raw !== null && typeof raw === 'object' ? raw.total : raw);
    return side(
      teamByName(league, t.name ?? ''),
      { name: t.name ?? 'TBD', logo: t.logo ?? '' },
      started ? (total ?? 0) : null,
      started ? parsePeriods(league, item, which) : [],
    );
  };
  const timeTbd = core.status?.short === 'TBD';
  const postseason = /post|playoff|final/i.test(String(core.stage ?? ''));
  return {
    id: `as-${league}-${core.id}`,
    league,
    start: timeTbd ? undecidedStart(timestamp * 1000) : new Date(timestamp * 1000).toISOString(),
    timeTbd,
    state,
    detail,
    home: build('home'),
    away: build('away'),
    situation: null,
    venue: core.venue?.name ?? null,
    note: postseason && core.week ? String(core.week) : null,
    postseason,
  };
}

export function parseStandings(league: LeagueId, response: any[]): StandingRow[] {
  // Non-football sports nest rows per group and repeat a team in several groups.
  const rows = new Map<string, StandingRow>();
  for (const item of response.flat(2)) {
    const team = teamByName(league, item.team?.name ?? '');
    if (!team || rows.has(team.id)) continue;
    const g = item.games;
    const wins = g ? Number(g.win?.total ?? 0) + Number(g.win_overtime?.total ?? 0) : Number(item.won ?? 0);
    const losses = g ? Number(g.lose?.total ?? 0) : Number(item.lost ?? 0);
    const other =
      league === 'nhl' ? Number(g?.lose_overtime?.total ?? 0) : league === 'nfl' ? Number(item.ties ?? 0) : null;
    const played = wins + losses + (other ?? 0);
    const totals = league === 'nhl' ? item.goals : item.points;
    // NBA scoring is shown per game; the other leagues use season totals.
    const scale = (v: number | null) => (v !== null && league === 'nba' && played ? v / played : v);
    rows.set(team.id, {
      team,
      wins,
      losses,
      other,
      points: league === 'nhl' ? Number(item.points ?? wins * 2 + (other ?? 0)) : null,
      pct: played ? (wins + (league === 'nfl' ? (other ?? 0) / 2 : 0)) / played : 0,
      scored: scale(num(totals?.for)),
      allowed: scale(num(totals?.against)),
      streak: item.streak ?? null,
      confRecord: item.records?.conference ?? null,
    });
  }
  return [...rows.values()];
}
