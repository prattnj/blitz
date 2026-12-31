import { readFileSync } from 'node:fs';
import type { GameSide, LeagueId, Team } from '../../shared/types.ts';

const data = JSON.parse(readFileSync(new URL('./catalog.json', import.meta.url), 'utf8')) as Record<LeagueId, Team[]>;

const normalize = (name: string) =>
  name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/\bst\b/g, 'state')
    .replace(/[^a-z0-9]/g, '');

// Names API-Sports may use that differ from ESPN's.
const ALIASES: Partial<Record<LeagueId, Record<string, string>>> = {
  nba: { 'Los Angeles Clippers': 'LA Clippers' },
  nhl: { 'Utah Hockey Club': 'Utah Mammoth' },
  mlb: { 'Oakland Athletics': 'Athletics' },
};

const byId = new Map<string, Team>();
const byName = new Map<string, Team>();

for (const [league, teams] of Object.entries(data)) {
  for (const team of teams) {
    byId.set(`${league}:${team.id}`, team);
    byName.set(`${league}:${normalize(team.name)}`, team);
  }
  // Shorter forms only count when a single team uses them.
  const short = new Map<string, Team | null>();
  for (const team of teams) {
    for (const form of new Set([team.shortName, team.location].map(normalize))) {
      short.set(form, short.has(form) ? null : team);
    }
  }
  for (const [form, team] of short) {
    const key = `${league}:${form}`;
    if (team && !byName.has(key)) byName.set(key, team);
  }
}

export const allTeams = (): Team[] => Object.values(data).flat();
export const teamsIn = (league: LeagueId): Team[] => data[league];
export const teamById = (league: LeagueId, id: string): Team | null => byId.get(`${league}:${id}`) ?? null;

export function teamByName(league: LeagueId, name: string): Team | null {
  return byName.get(`${league}:${normalize(ALIASES[league]?.[name] ?? name)}`) ?? null;
}

export const conferencesIn = (league: LeagueId): string[] => [...new Set(data[league].map((t) => t.conference))].sort();

export function side(
  team: Team | null,
  fallback: { name?: string; abbr?: string; logo?: string },
  score: number | null,
  periods: (number | null)[],
): GameSide {
  const name = team?.shortName ?? fallback.name ?? 'TBD';
  return {
    teamId: team?.id ?? null,
    name,
    abbr: team?.abbr ?? fallback.abbr ?? name.slice(0, 4).toUpperCase(),
    logo: team?.logo || fallback.logo || '',
    score,
    periods,
    rank: null,
    record: null,
  };
}
