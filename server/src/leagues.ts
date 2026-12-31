import type { LeagueId } from '../../shared/types.ts';

export type ApiSportsHost = 'american-football' | 'basketball' | 'baseball' | 'hockey';

export interface LeagueConfig {
  id: LeagueId;
  name: string;
  college: boolean;
  espnPath: string;
  /** Extra scoreboard query needed for ESPN to return every Division I game. */
  espnQuery: string;
  host: ApiSportsHost;
  apiSportsId: number;
  /** API-Sports season parameter for a given date. */
  season: (date: Date) => string;
  /** Regulation periods, used to label overtime. */
  periods: number;
}

// Seasons that start in the autumn belong to the year they started in.
const autumnYear = (d: Date) => (d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1);
const single = (d: Date) => String(autumnYear(d));
const double = (d: Date) => `${autumnYear(d)}-${autumnYear(d) + 1}`;

export const LEAGUES: Record<LeagueId, LeagueConfig> = {
  nfl: {
    id: 'nfl', name: 'NFL', college: false, espnPath: 'football/nfl', espnQuery: '',
    host: 'american-football', apiSportsId: 1, season: single, periods: 4,
  },
  mlb: {
    id: 'mlb', name: 'MLB', college: false, espnPath: 'baseball/mlb', espnQuery: '',
    host: 'baseball', apiSportsId: 1, season: (d) => String(d.getUTCFullYear()), periods: 9,
  },
  nba: {
    id: 'nba', name: 'NBA', college: false, espnPath: 'basketball/nba', espnQuery: '',
    host: 'basketball', apiSportsId: 12, season: double, periods: 4,
  },
  nhl: {
    id: 'nhl', name: 'NHL', college: false, espnPath: 'hockey/nhl', espnQuery: '',
    host: 'hockey', apiSportsId: 57, season: single, periods: 3,
  },
  ncaab: {
    id: 'ncaab', name: 'NCAAB', college: true, espnPath: 'basketball/mens-college-basketball',
    espnQuery: '&groups=50', host: 'basketball', apiSportsId: 116, season: double, periods: 2,
  },
  ncaaf: {
    id: 'ncaaf', name: 'NCAAF', college: true, espnPath: 'football/college-football',
    espnQuery: '&groups=80', host: 'american-football', apiSportsId: 2, season: single, periods: 4,
  },
};

/** ESPN names a season by the year it ends in, except football. */
export function espnSeason(league: LeagueId, date: Date): number {
  const start = Number(LEAGUES[league].season(date).slice(0, 4));
  return league === 'nba' || league === 'nhl' || league === 'ncaab' ? start + 1 : start;
}

/** "2026-27" when a season spans two years by name, otherwise "2026". */
export function seasonLabel(league: LeagueId, date: Date): string {
  const start = Number(LEAGUES[league].season(date).slice(0, 4));
  return espnSeason(league, date) === start ? String(start) : `${start}-${String(start + 1).slice(2)}`;
}

export const LEAGUE_IDS = Object.keys(LEAGUES) as LeagueId[];
export const isLeague = (v: unknown): v is LeagueId => typeof v === 'string' && Object.hasOwn(LEAGUES, v);
