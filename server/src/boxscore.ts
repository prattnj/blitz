import type { BoxScore, BoxScoreTable, LeagueId } from '../../shared/types.ts';
import { teamById } from './catalog.ts';
import { LEAGUES } from './leagues.ts';
import { parseTeamStats } from './teamstats.ts';

const TITLES: Record<string, string> = {
  defensive: 'Defense',
  defenses: 'Defense',
  kickReturns: 'Kick returns',
  puntReturns: 'Punt returns',
};
const title = (name: string | undefined) =>
  name ? (TITLES[name] ?? name.charAt(0).toUpperCase() + name.slice(1)) : null;

// ESPN sends 21 skater columns in no useful order, and repeats some baseball ones.
const SKATER_COLUMNS = ['G', 'A', '+/-', 'S', 'TOI', 'HT', 'BS', 'PIM', 'FW', 'FL', 'GV', 'TK'];
const GOALIE_COLUMNS = ['SA', 'GA', 'SV', 'SV%', 'TOI', 'PIM'];
const REPEATED = new Set(['H-AB', '#P', 'PC']);

function columnsFor(league: LeagueId, name: string | undefined, labels: string[]): number[] {
  if (league === 'nhl') {
    return (name === 'goalies' ? GOALIE_COLUMNS : SKATER_COLUMNS).map((c) => labels.indexOf(c)).filter((i) => i >= 0);
  }
  return labels.map((_, i) => i).filter((i) => league !== 'mlb' || !REPEATED.has(labels[i]!));
}

function parseTable(league: LeagueId, group: any): BoxScoreTable {
  const name = group.name ?? group.type;
  const labels: string[] = group.labels ?? [];
  const columns = columnsFor(league, name, labels);
  const select = (values: string[]) => columns.map((i) => values[i] ?? '');
  const athletes: any[] = group.athletes ?? [];
  const played = athletes.filter((a) => !a.didNotPlay && a.stats?.length);
  return {
    title: title(name),
    columns: select(labels),
    rows: played.map((a) => ({
      id: a.athlete.id ?? null,
      name: a.athlete.shortName ?? a.athlete.displayName,
      position: a.position?.abbreviation ?? a.athlete.position?.abbreviation ?? null,
      starter: a.starter === true,
      values: select(a.stats),
    })),
    totals: group.totals?.length ? select(group.totals) : null,
    didNotPlay: athletes.filter((a) => a.didNotPlay).map((a) => a.athlete.shortName ?? a.athlete.displayName),
  };
}

/** Null when the game has no statistics, as with some smaller college games. */
export function parseBoxScore(league: LeagueId, body: any): BoxScore | null {
  const competition = body.header?.competitions?.[0];
  const sides = ['away', 'home'].map((which) => competition?.competitors?.find((c: any) => c.homeAway === which)?.team);
  if (!sides[0] || !sides[1]) return null;

  const find = (list: any[] | undefined, id: string) => list?.find((x) => String(x.team?.id) === String(id));
  const [away, home] = sides.map((t) => find(body.boxscore?.teams, t.id));
  const teams = sides.map((t) => {
    const team = teamById(league, String(t.id));
    const groups: any[] = find(body.boxscore?.players, t.id)?.statistics ?? [];
    return {
      name: team?.shortName ?? t.shortDisplayName ?? t.displayName ?? t.abbreviation,
      abbr: team?.abbr ?? t.abbreviation,
      tables: groups.map((g) => parseTable(league, g)).filter((t) => t.rows.length),
    };
  });
  // Before a game, ESPN sends season averages here instead of game statistics.
  const started = competition.status?.type?.state !== 'pre';
  const stats = started ? parseTeamStats(league, away, home) : [];
  if (!stats.length && teams.every((t) => !t.tables.length)) return null;
  return { away: teams[0]!, home: teams[1]!, stats };
}

export const summaryUrl = (league: LeagueId, eventId: string) =>
  `https://site.api.espn.com/apis/site/v2/sports/${LEAGUES[league].espnPath}/summary?event=${eventId}`;
