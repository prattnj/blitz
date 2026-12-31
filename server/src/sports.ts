import type {
  BoxScore, Game, GameSide, LeagueId, ScheduleEntry, ScheduleResponse, ScoresResponse, Source, StandingRow, StandingsResponse, TeamPage, TeamSchedule,
} from '../../shared/types.ts';
import { ApiSports, SourceUnavailable } from './apisports.ts';
import { DAY, MINUTE } from './cache.ts';
import { teamById } from './catalog.ts';
import type { Config } from './config.ts';
import { Espn, NotFound } from './espn.ts';
import { mapLimit } from './http.ts';
import { espnSeason, isLeague, LEAGUES, LEAGUE_IDS, seasonLabel } from './leagues.ts';
import { majorGames, POSTSEASON_MONTHS } from './major.ts';
import { addDays, addMonths, dayKey, dayRange, easternDay } from './time.ts';

const byStart = (a: Game, b: Game) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id);
const uniqueById = (games: Game[]) => [...new Map(games.map((g) => [g.id, g])).values()];
const involves = (g: Game, teamId: string) => g.home.teamId === teamId || g.away.teamId === teamId;

export function parseTeamKey(key: string): { league: LeagueId; id: string } | null {
  const [league, id] = key.split(':');
  return isLeague(league) && id && teamById(league, id) ? { league, id } : null;
}

const isFinal = (g: Game) => g.state === 'final';
const teamIds = (g: Game) => [g.home.teamId, g.away.teamId].filter((id) => id !== null);

/** Finds a game in another source's list. The closest start tells doubleheaders apart. */
function sameGame(target: { start: string; teams: string[] }, candidates: Game[]): Game | undefined {
  if (!target.teams.length) return undefined;
  const distance = (g: Game) => Math.abs(Date.parse(g.start) - Date.parse(target.start));
  return candidates
    .filter((g) => target.teams.every((id) => involves(g, id)))
    .sort((a, b) => distance(a) - distance(b))[0];
}

const recordText = (row: StandingRow) =>
  [row.wins, row.losses, ...(row.other || row.team.league === 'nhl' ? [row.other ?? 0] : [])].join('-');

const gamesPlayed = (record: string | null) => (record ? record.split('-').reduce((sum, n) => sum + Number(n), 0) : -1);

export class Sports {
  private api: ApiSports;
  private espn: Espn;
  private config: Config;
  private now: () => number;

  constructor(deps: { api: ApiSports; espn: Espn; config: Config; now: () => number }) {
    this.api = deps.api;
    this.espn = deps.espn;
    this.config = deps.config;
    this.now = deps.now;
  }

  async scores(
    leagues: LeagueId[],
    zone: string,
    filter: { conference?: string; favorites?: string[] } = {},
  ): Promise<ScoresResponse> {
    const today = dayKey(this.now(), zone);
    const from = addDays(today, -7);
    const to = addDays(today, 7);
    // Local days can straddle two Eastern dates.
    const days = dayRange(addDays(from, -1), addDays(to, 1));

    const sources = new Set<Source>();
    const failed: LeagueId[] = [];
    const lists = await Promise.all(
      leagues.map(async (league) => {
        try {
          const { games, source } = await this.games(league, days);
          sources.add(source);
          return await this.withRanks(league, await this.withRecords(league, games));
        } catch (error) {
          console.error(`${league} scores failed:`, error);
          failed.push(league);
          return [];
        }
      }),
    );
    let games = lists.flat();

    if (filter.favorites) {
      const wanted = new Set(filter.favorites);
      games = games.filter((g) => [g.home, g.away].some((s) => s.teamId && wanted.has(`${g.league}:${s.teamId}`)));
    }
    if (filter.conference === 'top25') {
      games = games.filter((g) => g.home.rank !== null || g.away.rank !== null);
    } else if (filter.conference) {
      games = games.filter((g) =>
        [g.home, g.away].some((s) => s.teamId && teamById(g.league, s.teamId)?.conference === filter.conference),
      );
    }

    const result: ScoresResponse = { today: [], past: [], future: [], sources: [...sources], failed };
    for (const game of games.sort(byStart)) {
      const day = dayKey(game.start, zone);
      // A game that runs past midnight still belongs with today's scores.
      if (day === today || (game.state === 'live' && day < today)) result.today.push(game);
      else if (day >= from && day < today) result.past.push(game);
      else if (day > today && day <= to) result.future.push(game);
    }
    result.past.reverse();
    return result;
  }

  async standings(league: LeagueId, view: 'table' | 'top25'): Promise<StandingsResponse> {
    if (view === 'top25') {
      return { kind: 'poll', poll: await this.espn.poll(league), source: this.label('espn') };
    }
    // API-Sports has no conference breakdown for college.
    if (!LEAGUES[league].college) {
      try {
        const rows = await this.api.standings(league, LEAGUES[league].season(new Date(this.now())));
        return { kind: 'table', rows, source: this.label('api-sports') };
      } catch (error) {
        if (!(error instanceof SourceUnavailable)) throw error;
      }
    }
    return { kind: 'table', rows: (await this.espn.standings(league)).rows, source: this.label('espn') };
  }

  async schedule(month: string, favorites: string[]): Promise<ScheduleResponse> {
    const failed = new Set<LeagueId>();
    const attempt = async <T>(league: LeagueId, load: () => Promise<T[]>): Promise<T[]> => {
      try {
        return await load();
      } catch (error) {
        console.error(`${league} schedule failed:`, error);
        failed.add(league);
        return [];
      }
    };

    // Pad by a day so the client can place games in its own time zone.
    const from = addDays(`${month}-01`, -1);
    const to = addDays(`${addMonths(month, 1)}-01`, 1);
    const inMonth = (g: Game) => easternDay(g.start) >= from && easternDay(g.start) <= to;

    const teams = favorites.map(parseTeamKey).filter((t) => t !== null);
    const [favoriteLists, majorLists] = await Promise.all([
      mapLimit(teams, 4, ({ league, id }) =>
        attempt(league, () => this.teamGames(league, id, new Date(`${month}-15T12:00:00Z`))),
      ),
      mapLimit(LEAGUE_IDS, 3, (league) => attempt(league, () => this.majors(league, month))),
    ]);

    // Undecided matchups have no teams to compare, so they only ever match themselves.
    const matchKey = (g: Game) =>
      g.home.teamId && g.away.teamId
        ? `${g.league}|${easternDay(g.start)}|${[g.home.teamId, g.away.teamId].sort().join('-')}`
        : g.id;
    const majors = new Map(majorLists.flat().filter(inMonth).map((g) => [matchKey(g), g]));

    const entries = new Map<string, ScheduleEntry>();
    for (const game of favoriteLists.flat().filter(inMonth)) {
      const major = majors.get(matchKey(game));
      majors.delete(matchKey(game));
      if (!entries.has(game.id)) {
        entries.set(game.id, { game: { ...game, note: major?.note ?? game.note }, reason: 'favorite' });
      }
    }
    for (const game of majors.values()) entries.set(game.id, { game, reason: 'major' });

    const ranked = new Map(
      (
        await Promise.all(
          LEAGUE_IDS.map((l) => this.withRanks(l, [...entries.values()].map((e) => e.game).filter((g) => g.league === l))),
        )
      ).flat().map((g) => [g.id, g]),
    );
    return {
      entries: [...entries.values()].map((e) => ({ ...e, game: ranked.get(e.game.id)! })).sort((a, b) => byStart(a.game, b.game)),
      failed: [...failed],
    };
  }

  /** Always from ESPN, so opening one never costs API-Sports quota. */
  async boxScore(league: LeagueId, game: { id: string; start: string; teams: string[] }): Promise<BoxScore> {
    const direct = new RegExp(`^espn-${league}-(\\d+)$`).exec(game.id)?.[1];
    if (direct) return this.espn.boxScore(league, direct);
    const match = sameGame(game, await this.espn.day(league, easternDay(game.start)));
    if (!match) throw new NotFound('No box score');
    return this.espn.boxScore(league, match.id.slice(`espn-${league}-`.length));
  }

  async teamPage(league: LeagueId, id: string): Promise<TeamPage> {
    const team = teamById(league, id);
    if (!team) throw new NotFound('Team not found');
    const [roster, games, standings] = await Promise.all([
      this.espn.roster(league, id).catch(() => null),
      this.teamGames(league, id, new Date(this.now())).catch(() => []),
      this.espn.standings(league).catch(() => null),
    ]);
    const row = standings?.rows.find((r) => r.team.id === id);
    const recent = games.filter((g) => g.state === 'final').slice(-5).reverse();
    const upcoming = games
      .filter((g) => g.state === 'live' || (g.state === 'pre' && Date.parse(g.start) > this.now() - DAY))
      .slice(0, 5);
    const complete = async (list: Game[]) => this.withRanks(league, await this.withRecords(league, list, isFinal));
    return {
      team,
      record: row ? recordText(row) : (roster?.record ?? null),
      standing: roster?.standing ?? null,
      coach: roster?.coach ?? null,
      roster: roster?.groups ?? [],
      recent: await complete(recent),
      upcoming: await complete(upcoming),
    };
  }

  /** ESPN first: it leaves out preseason games and costs no API-Sports quota. */
  async teamSchedule(league: LeagueId, id: string): Promise<TeamSchedule> {
    if (!teamById(league, id)) throw new NotFound('Team not found');
    const date = new Date(this.now());
    const season = await this.espn.teamSchedule(league, id, espnSeason(league, date)).catch(() => []);
    const games = season.length ? await this.withCurrentScores(league, id, season) : await this.teamGames(league, id, date);
    return { season: seasonLabel(league, date), games: await this.withRanks(league, await this.withRecords(league, games, isFinal)) };
  }

  /** Games on the given Eastern dates: API-Sports when it can answer, otherwise ESPN. */
  private async games(league: LeagueId, days: string[]): Promise<{ games: Game[]; source: Source }> {
    const wanted = new Set(days);
    let season: Game[];
    try {
      const seasons = new Set([days[0]!, days.at(-1)!].map((d) => LEAGUES[league].season(new Date(`${d}T12:00:00Z`))));
      const lists = await Promise.all([...seasons].map((s) => this.api.season(league, s)));
      season = uniqueById(lists.flat()).filter((g) => wanted.has(easternDay(g.start)));
    } catch (error) {
      if (!(error instanceof SourceUnavailable)) throw error;
      const lists = await mapLimit(days, 4, (d) => this.espn.day(league, d));
      return { games: uniqueById(lists.flat()), source: this.label('espn') };
    }

    // The season list is refreshed twice a day, so days with games under way need newer data.
    const soon = new Date(this.now() + 10 * MINUTE).toISOString();
    const stale = new Set(
      season
        .filter((g) => (g.state === 'pre' || g.state === 'live') && g.start <= soon)
        .map((g) => easternDay(g.start)),
    );
    for (const day of stale) {
      const fresh = await this.freshDay(league, day);
      if (fresh.length) season = [...season.filter((g) => easternDay(g.start) !== day), ...fresh];
    }
    return { games: season, source: this.label('api-sports') };
  }

  /** ESPN first, because polling live games would soon spend the API-Sports quota. */
  private async freshDay(league: LeagueId, day: string): Promise<Game[]> {
    const current = await this.espn.day(league, day, 2 * MINUTE).catch(() => []);
    if (current.length) return current;
    try {
      return await this.api.day(league, day);
    } catch {
      return this.espn.day(league, day).catch(() => []);
    }
  }

  /** One team's full season, with current scores for games in progress. */
  private async teamGames(league: LeagueId, id: string, date: Date): Promise<Game[]> {
    let games: Game[] = [];
    try {
      games = (await this.api.season(league, LEAGUES[league].season(date))).filter((g) => involves(g, id));
    } catch (error) {
      if (!(error instanceof SourceUnavailable)) throw error;
    }
    // Also covers a team whose API-Sports name could not be matched.
    if (!games.length) games = await this.espn.teamSchedule(league, id, espnSeason(league, date));
    return this.withCurrentScores(league, id, games);
  }

  /** Season lists are hours old, so games that have started since get fresh scores. Sorted by start. */
  private async withCurrentScores(league: LeagueId, id: string, games: Game[]): Promise<Game[]> {
    const recent = [easternDay(this.now() - DAY), easternDay(this.now())];
    const unsettled = games.some(
      (g) => recent.includes(easternDay(g.start)) && (g.state === 'pre' || g.state === 'live') && Date.parse(g.start) <= this.now(),
    );
    if (unsettled) {
      const current = await this.games(league, recent).catch(() => null);
      const mine = current?.games.filter((g) => involves(g, id)) ?? [];
      const replaced = new Set(mine.map((g) => easternDay(g.start)));
      games = [...games.filter((g) => !replaced.has(easternDay(g.start))), ...mine];
    }
    return [...games].sort(byStart);
  }

  /** ESPN only: API-Sports does not label rounds or series games. */
  private async majors(league: LeagueId, month: string): Promise<Game[]> {
    const relevant = (m: string) => this.config.mock || POSTSEASON_MONTHS[league].includes(Number(m.slice(5)));
    if (!relevant(month)) return [];
    // The previous month supplies earlier games of a series that is still going.
    const months = [addMonths(month, -1), month].filter(relevant);
    const lists = await Promise.all(months.map((m) => this.espn.month(league, m)));
    return majorGames(league, lists.flat());
  }

  private async withRanks(league: LeagueId, games: Game[]): Promise<Game[]> {
    if (!LEAGUES[league].college) return games;
    if (!games.length) return games;
    const current = await this.espn.poll(league).catch(() => null);
    const currentRanks = Object.fromEntries((current?.teams ?? []).map((t) => [t.team.id, t.rank]));
    const seasonOf = (g: Game) => espnSeason(league, new Date(g.start));
    const isCurrent = (g: Game) => current !== null && seasonOf(g) === current.season && easternDay(g.start) >= current.date;

    const seasons = [...new Set(games.filter((g) => !isCurrent(g)).map(seasonOf))];
    const history = new Map(
      await Promise.all(
        seasons.map(async (s) => {
          const polls = await this.espn.apPolls(league, s).catch((error) => {
            console.error(`${league} ${s} poll history failed:`, error);
            return [];
          });
          return [s, polls] as const;
        }),
      ),
    );
    return games.map((g) => {
      const day = easternDay(g.start);
      const ranks = isCurrent(g) ? currentRanks : (history.get(seasonOf(g))!.findLast((p) => p.date <= day)?.ranks ?? {});
      const rank = (id: string | null) => (id ? (ranks[id] ?? null) : null);
      return {
        ...g,
        home: { ...g.home, rank: rank(g.home.teamId) },
        away: { ...g.away, rank: rank(g.away.teamId) },
      };
    });
  }

  /**
   * Finished games get each team's record after that result, other games the current one.
   * API-Sports games carry no records, so those come from ESPN's copy of the same game.
   * `lookUp` picks which games are worth a request for that day's scoreboard.
   */
  private async withRecords(league: LeagueId, games: Game[], lookUp: (g: Game) => boolean = () => true): Promise<Game[]> {
    const missing = (g: Game) => !g.home.record && !g.away.record && teamIds(g).length > 0;
    let down = false;
    const days = [...new Set(games.filter((g) => missing(g) && lookUp(g)).map((g) => easternDay(g.start)))];
    const [lists, standings] = await Promise.all([
      mapLimit(days, 4, async (day) => {
        const list = down ? [] : await this.espn.day(league, day).catch(() => {
          down = true;
          return [];
        });
        return [day, list] as const;
      }),
      games.some((g) => g.state === 'pre' || g.state === 'live') ? this.espn.standings(league).catch(() => null) : null,
    ]);
    const byDay = new Map(lists);
    const current = new Map(standings?.rows.map((r) => [r.team.id, recordText(r)]));

    return games.map((g) => {
      const match = missing(g) ? sameGame({ start: g.start, teams: teamIds(g) }, byDay.get(easternDay(g.start)) ?? []) : undefined;
      // An older copy from before the final whistle would have the record from before the game.
      const usable = match && (!isFinal(g) || isFinal(match)) ? [match.home, match.away] : [];
      const upToDate = (g.state === 'pre' || g.state === 'live') && standings?.season === espnSeason(league, new Date(g.start));
      const withRecord = (s: GameSide): GameSide => {
        if (!s.teamId) return s;
        const record = s.record ?? usable.find((o) => o.teamId === s.teamId)?.record ?? null;
        const latest = upToDate ? (current.get(s.teamId) ?? null) : null;
        // Either source can be the first to count a result.
        return { ...s, record: gamesPlayed(latest) > gamesPlayed(record) ? latest : record };
      };
      return { ...g, home: withRecord(g.home), away: withRecord(g.away) };
    });
  }

  private label(source: Source): Source {
    return this.config.mock ? 'mock' : source;
  }
}
