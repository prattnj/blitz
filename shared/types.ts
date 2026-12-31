export type LeagueId = 'nfl' | 'mlb' | 'nba' | 'nhl' | 'ncaab' | 'ncaaf';

export interface Team {
  id: string;
  league: LeagueId;
  name: string;
  shortName: string;
  location: string;
  abbr: string;
  logo: string;
  color: string;
  conference: string;
  division: string | null;
}

export type GameState = 'pre' | 'live' | 'final' | 'off';

export interface GameSide {
  /** Null when the opponent is not in the catalog (e.g. a non-Division I school) or is TBD. */
  teamId: string | null;
  name: string;
  abbr: string;
  logo: string;
  score: number | null;
  periods: (number | null)[];
  /** Poll position when the game was played, or the current one if it has not been. College only. */
  rank: number | null;
  /** Overall record after a finished game, otherwise the current one. Not filled in for the Schedule screen. */
  record: string | null;
}

/** Where a live football game stands. ESPN clears it around kickoffs. */
export interface Situation {
  possession: 'home' | 'away';
  /** "3rd & 3", "1st & GOAL" */
  down: string | null;
  /** "UGA 39" */
  spot: string | null;
}

export interface Game {
  id: string;
  league: LeagueId;
  start: string;
  timeTbd: boolean;
  state: GameState;
  /** "Q3 4:12", "Final/OT", "Postponed". Empty for upcoming games. */
  detail: string;
  home: GameSide;
  away: GameSide;
  venue: string | null;
  note: string | null;
  postseason: boolean;
  situation: Situation | null;
}

export interface BoxScoreTable {
  title: string | null;
  columns: string[];
  rows: { id: string | null; name: string; position: string | null; starter: boolean; values: string[] }[];
  totals: string[] | null;
  didNotPlay: string[];
}

export interface BoxScoreTeam {
  name: string;
  abbr: string;
  tables: BoxScoreTable[];
}

export interface StatRow {
  label: string;
  away: string;
  home: string;
  /** Details the row above it. */
  sub: boolean;
  /** The away team's part of the comparison bar, from 0 to 1. Null when there is nothing to compare. */
  awayShare: number | null;
}

export interface StatGroup {
  title: string;
  rows: StatRow[];
}

export interface BoxScore {
  away: BoxScoreTeam;
  home: BoxScoreTeam;
  stats: StatGroup[];
}

export type Source = 'api-sports' | 'espn' | 'mock';

export interface ScoresResponse {
  today: Game[];
  past: Game[];
  future: Game[];
  sources: Source[];
  /** Leagues whose data could not be loaded. */
  failed: LeagueId[];
}

export interface StandingRow {
  team: Team;
  wins: number;
  losses: number;
  /** Ties in the NFL, overtime losses in the NHL. */
  other: number | null;
  points: number | null;
  pct: number;
  scored: number | null;
  allowed: number | null;
  streak: string | null;
  confRecord: string | null;
}

export interface RankedTeam {
  rank: number;
  previous: number | null;
  record: string | null;
  points: number | null;
  team: { id: string | null; name: string; logo: string };
}

export interface Poll {
  name: string;
  isAp: boolean;
  /** Release date, YYYY-MM-DD. */
  date: string;
  /** The year ESPN names the season by. */
  season: number;
  teams: RankedTeam[];
}

export type StandingsResponse =
  | { kind: 'table'; rows: StandingRow[]; source: Source }
  | { kind: 'poll'; poll: Poll; source: Source };

export interface ScheduleEntry {
  game: Game;
  reason: 'favorite' | 'major';
}

export interface ScheduleResponse {
  entries: ScheduleEntry[];
  failed: LeagueId[];
}

export interface RosterPlayer {
  id: string;
  name: string;
  jersey: string | null;
  position: string | null;
  height: string | null;
  weight: string | null;
  age: number | null;
  headshot: string | null;
}

export interface RosterGroup {
  name: string;
  players: RosterPlayer[];
}

export interface TeamPage {
  team: Team;
  record: string | null;
  standing: string | null;
  coach: string | null;
  roster: RosterGroup[];
  recent: Game[];
  upcoming: Game[];
}

export interface TeamSchedule {
  /** "2026" or "2026-27". */
  season: string;
  /** Oldest first, without preseason. */
  games: Game[];
}

export interface Player {
  id: string;
  league: LeagueId;
  name: string;
  jersey: string | null;
  position: string | null;
  headshot: string | null;
  team: { id: string; name: string; color: string } | null;
  facts: { label: string; value: string }[];
  statsTitle: string | null;
  stats: { label: string; value: string; rank: string | null }[];
}

export interface Settings {
  /** Team keys in "league:teamId" form. */
  favorites: string[];
  /** IANA zone, or "auto" to follow the device. */
  timezone: string;
  hour12: boolean;
  defaultLeague: LeagueId | 'favorites';
  leagueOrder: LeagueId[];
  hiddenLeagues: LeagueId[];
  teamNames: 'full' | 'abbr';
  showLogos: boolean;
  reduceMotion: boolean;
}

export interface QuotaStatus {
  host: string;
  used: number;
  limit: number;
}

export interface StatusResponse {
  mode: 'mock' | 'prod';
  apiSportsKey: boolean;
  quotas: QuotaStatus[];
  /** Seasons API-Sports has refused on the current plan; ESPN covers these. */
  blocked: string[];
}

export interface SessionResponse {
  authenticated: boolean;
  passcodeRequired: boolean;
}

export interface MetaResponse {
  leagues: { id: LeagueId; name: string; college: boolean; conferences: string[] }[];
  teams: Team[];
}
