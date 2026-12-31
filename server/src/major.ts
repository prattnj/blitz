import type { Game, LeagueId } from '../../shared/types.ts';

/** Months (1-12) in which a league can play a major postseason game. */
export const POSTSEASON_MONTHS: Record<LeagueId, number[]> = {
  nfl: [1, 2],
  ncaaf: [12, 1],
  ncaab: [3, 4],
  nba: [4, 5, 6],
  nhl: [4, 5, 6],
  mlb: [9, 10, 11],
};

const CHAMPIONSHIP: Partial<Record<LeagueId, RegExp>> = {
  nba: /^NBA Finals/i,
  nhl: /Stanley Cup Final/i,
  mlb: /World Series/i,
};
const PENULTIMATE: Partial<Record<LeagueId, RegExp>> = {
  nba: /\b(East|West)(ern Conference)? Finals\b/i,
  nhl: /\b(East|West)(ern Conference)? Finals?\b/i,
  mlb: /\b[AN]LCS\b/i,
};

const bestOf = (note: string) => (/\b[AN]LWC\b|Wild Card/i.test(note) ? 3 : /\b[AN]LDS\b/i.test(note) ? 5 : 7);

const pairKey = (g: Game) => [g.home.teamId, g.away.teamId].sort().join('-');

/** Most wins either team had when this game started. */
function leaderWinsBefore(game: Game, series: Game[]): number {
  const wins = new Map<string | null, number>();
  for (const g of series) {
    if (g.state !== 'final' || g.start >= game.start) continue;
    const winner = (g.home.score ?? 0) > (g.away.score ?? 0) ? g.home.teamId : g.away.teamId;
    wins.set(winner, (wins.get(winner) ?? 0) + 1);
  }
  return Math.max(0, ...wins.values());
}

/**
 * Picks the postseason games worth showing to someone who follows neither team.
 * `games` must include the earlier games of any series in progress.
 */
export function majorGames(league: LeagueId, games: Game[]): Game[] {
  const postseason = games.filter((g) => g.postseason && g.note && g.state !== 'off');

  switch (league) {
    case 'nfl':
      return postseason.filter((g) => !/pro bowl/i.test(g.note!));
    case 'ncaaf':
      return postseason.filter((g) => /College Football Playoff/i.test(g.note!));
    case 'ncaab':
      return postseason.filter((g) =>
        /NCAA Men's Basketball Championship - (Final Four|National Championship|National Semifinal)/i.test(g.note!),
      );
  }

  const series = Map.groupBy(postseason, pairKey);
  return postseason.filter((g) => {
    const note = g.note!;
    if (CHAMPIONSHIP[league]!.test(note)) return true;
    const length = bestOf(note);
    const gameNumber = Number(/Game (\d+)/i.exec(note)?.[1] ?? 0);
    if (gameNumber === length) return true;
    if (!PENULTIMATE[league]!.test(note)) return false;
    return leaderWinsBefore(g, series.get(pairKey(g))!) === Math.ceil(length / 2) - 1;
  });
}
