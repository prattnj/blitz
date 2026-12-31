import type {
  BoxScore, Game, GameSide, GameState, LeagueId, Player, Poll, RosterGroup, RosterPlayer, Situation, StandingRow,
} from '../../shared/types.ts';
import { parseBoxScore, summaryUrl } from './boxscore.ts';
import { Cache, DAY, HOUR, MINUTE, SECOND } from './cache.ts';
import { side, teamById } from './catalog.ts';
import { mapLimit, type Http } from './http.ts';
import { LEAGUES } from './leagues.ts';
import { easternDay, undecidedStart } from './time.ts';

const SITE = 'https://site.api.espn.com/apis';
const WEB = 'https://site.web.api.espn.com/apis';
const CORE = 'https://sports.core.api.espn.com/v2/sports';

export interface TeamRoster {
  record: string | null;
  standing: string | null;
  coach: string | null;
  groups: RosterGroup[];
}

/** One week's AP poll: rank by team ID, from its release date. */
export interface WeeklyPoll {
  date: string;
  ranks: Record<string, number>;
}

export interface Standings {
  /** The year ESPN names the season by. In the offseason this is still the last one played. */
  season: number;
  rows: StandingRow[];
}

export class NotFound extends Error {}

export class Espn {
  private cache: Cache;
  private http: Http;
  private now: () => number;

  constructor(deps: { cache: Cache; http: Http; now: () => number }) {
    this.cache = deps.cache;
    this.http = deps.http;
    this.now = deps.now;
  }

  /** `maxStale` limits how old the scores may be when ESPN cannot be reached. */
  day(league: LeagueId, day: string, maxStale?: number): Promise<Game[]> {
    return this.scoreboard(league, day.replaceAll('-', ''), (games) => {
      if (day < easternDay(this.now() - 36 * HOUR)) return games.some((g) => g.state === 'live') ? HOUR : 7 * DAY;
      return this.liveTtl(games, 6 * HOUR);
    }, maxStale);
  }

  /** `month` is YYYY-MM. */
  month(league: LeagueId, month: string): Promise<Game[]> {
    return this.scoreboard(league, month.replace('-', ''), (games) =>
      month < easternDay(this.now() - 3 * DAY).slice(0, 7)
        ? 14 * DAY
        : Math.max(this.liveTtl(games, 6 * HOUR), 5 * MINUTE),
    );
  }

  teamSchedule(league: LeagueId, teamId: string, season: number): Promise<Game[]> {
    return this.cache.get(
      `espn:team-schedule:v2:${league}:${teamId}:${season}`,
      async () => {
        const base = `${SITE}/site/v2/sports/${LEAGUES[league].espnPath}/teams/${teamId}/schedule?season=${season}`;
        const parts = await Promise.all([2, 3].map((type) => this.get(`${base}&seasontype=${type}`)));
        const games: Game[] = parts.flatMap((p) => (p.events ?? []).map((e: any) => parseEvent(league, e)));
        return [...new Map(games.map((g) => [g.id, g])).values()];
      },
      { ttl: 6 * HOUR },
    );
  }

  standings(league: LeagueId): Promise<Standings> {
    return this.cache.get(
      `espn:standings:v2:${league}`,
      async () => {
        const body = await this.get(`${SITE}/v2/sports/${LEAGUES[league].espnPath}/standings?level=3`);
        const rows: StandingRow[] = [];
        let season = 0;
        const visit = (node: any) => {
          season = Math.max(season, node.standings?.season ?? 0);
          for (const entry of node.standings?.entries ?? []) {
            const row = parseStanding(league, entry);
            if (row) rows.push(row);
          }
          node.children?.forEach(visit);
        };
        visit(body);
        return { season, rows };
      },
      { ttl: 30 * MINUTE },
    );
  }

  /** AP Top 25, or the closest available poll when ESPN is not carrying it. */
  poll(league: LeagueId): Promise<Poll> {
    return this.cache.get(
      `espn:poll:v2:${league}`,
      async () => {
        const body = await this.get(`${SITE}/site/v2/sports/${LEAGUES[league].espnPath}/rankings`);
        const polls: any[] = body.rankings ?? [];
        const ap = polls.find((p) => /\bAP\b/.test(p.name));
        const poll = ap ?? polls.find((p) => /coaches/i.test(p.name)) ?? polls[0];
        if (!poll) throw new NotFound('No rankings available');
        return {
          name: poll.name,
          isAp: Boolean(ap),
          date: easternDay(poll.date ?? this.now()),
          season: poll.season?.year ?? body.latestSeason?.year,
          teams: poll.ranks.map((r: any) => {
            const team = teamById(league, r.team.id);
            return {
              rank: r.current,
              previous: r.previous || null,
              record: r.recordSummary ?? null,
              points: r.points ?? null,
              team: {
                id: team?.id ?? null,
                name: team?.shortName ?? r.team.nickname ?? r.team.location,
                logo: team?.logo ?? r.team.logos?.[0]?.href ?? '',
              },
            };
          }),
        };
      },
      { ttl: 6 * HOUR },
    );
  }

  /** Every AP poll of a season, oldest first. */
  async apPolls(league: LeagueId, season: number): Promise<WeeklyPoll[]> {
    const [sport, name] = LEAGUES[league].espnPath.split('/');
    const base = `${CORE}/${sport}/leagues/${name}/seasons/${season}`;
    const weeks = await this.cache.get(
      `espn:ap-weeks:${league}:${season}`,
      async () => {
        // ESPN numbers the AP poll 1 in both sports.
        const body = await this.get(`${base}/rankings/1`);
        return (body.rankings ?? []).flatMap((r: any): string[] => /types\/\d+\/weeks\/\d+/.exec(r.$ref) ?? []) as string[];
      },
      { ttl: 6 * HOUR, maxStale: 30 * DAY },
    );
    const polls = await mapLimit(weeks, 6, (week) =>
      this.cache.get(
        `espn:ap:${league}:${season}:${week}`,
        async (): Promise<WeeklyPoll | null> => {
          const body = await this.get(`${base}/${week}/rankings/1`).catch((error) => {
            if (error instanceof NotFound) return null;
            throw error;
          });
          if (!body?.ranks?.length) return null;
          const ranks = body.ranks.flatMap((r: any) => {
            const id = /\/teams\/(\d+)/.exec(r.team?.$ref)?.[1];
            return id ? [[id, r.current]] : [];
          });
          return { date: easternDay(body.date), ranks: Object.fromEntries(ranks) };
        },
        { ttl: (poll) => (poll ? 30 * DAY : 6 * HOUR), maxStale: 365 * DAY },
      ),
    );
    return polls.filter((p) => p !== null).sort((a, b) => a.date.localeCompare(b.date));
  }

  async boxScore(league: LeagueId, eventId: string): Promise<BoxScore> {
    const { box } = await this.cache.get(
      `espn:box:v2:${league}:${eventId}`,
      async () => {
        const body = await this.get(summaryUrl(league, eventId));
        const competition = body.header?.competitions?.[0];
        return {
          box: parseBoxScore(league, body),
          state: competition?.status?.type?.state as string | undefined,
          start: Date.parse(competition?.date),
        };
      },
      {
        ttl: ({ box, state, start }) => {
          if (state !== 'post') return 30 * SECOND;
          // Scorers correct statistics for a while after a game ends.
          return box && this.now() - start > DAY ? 7 * DAY : 10 * MINUTE;
        },
      },
    );
    if (!box) throw new NotFound('No box score');
    return box;
  }

  roster(league: LeagueId, teamId: string): Promise<TeamRoster> {
    return this.cache.get(
      `espn:roster:${league}:${teamId}`,
      async () => parseRoster(await this.get(`${SITE}/site/v2/sports/${LEAGUES[league].espnPath}/teams/${teamId}/roster`)),
      { ttl: 12 * HOUR },
    );
  }

  player(league: LeagueId, id: string): Promise<Player> {
    return this.cache.get(
      `espn:player:${league}:${id}`,
      async () => {
        const body = await this.get(`${WEB}/common/v3/sports/${LEAGUES[league].espnPath}/athletes/${id}`);
        if (!body.athlete) throw new NotFound('Player not found');
        return parsePlayer(league, body.athlete);
      },
      { ttl: 6 * HOUR },
    );
  }

  private scoreboard(league: LeagueId, dates: string, ttl: (games: Game[]) => number, maxStale?: number): Promise<Game[]> {
    const { espnPath, espnQuery } = LEAGUES[league];
    // Above 500, ESPN silently returns only 25 football games. Basketball needs more for a full March.
    const limit = league === 'ncaab' ? 1000 : 500;
    return this.cache.get(
      `espn:scoreboard:v2:${league}:${dates}`,
      async () => {
        const body = await this.get(`${SITE}/site/v2/sports/${espnPath}/scoreboard?dates=${dates}${espnQuery}&limit=${limit}`);
        return (body.events ?? []).map((e: any) => parseEvent(league, e));
      },
      { ttl, maxStale },
    );
  }

  /** Poll quickly during games, otherwise wait until the next one starts. */
  private liveTtl(games: Game[], idle: number): number {
    if (games.some((g) => g.state === 'live')) return 30 * SECOND;
    const starts = games.filter((g) => g.state === 'pre').map((g) => Date.parse(g.start));
    return Math.min(idle, Math.max(Math.min(...starts, Infinity) - this.now(), MINUTE));
  }

  private async get(url: string): Promise<any> {
    const res = await this.http(url);
    if (res.status === 404 || res.status === 400) throw new NotFound(`ESPN returned ${res.status}`);
    if (res.status !== 200 || !res.body) throw new Error(`ESPN returned ${res.status} for ${url}`);
    return res.body;
  }
}

/** Scoreboards send scores as strings; team schedules send { value }. */
const scoreOf = (raw: any): number | null => {
  const value = raw !== null && typeof raw === 'object' ? raw.value : raw;
  return value === undefined || value === null || value === '' ? null : Number(value);
};

function parseSituation(c: any): Situation | null {
  const { possession, shortDownDistanceText, possessionText } = c.situation ?? {};
  const holder = possession && c.competitors.find((x: any) => String(x.team?.id) === String(possession));
  if (!holder) return null;
  return {
    possession: holder.homeAway,
    down: shortDownDistanceText?.replace(/goal/i, 'GOAL') || null,
    spot: possessionText || null,
  };
}

export function parseEvent(league: LeagueId, event: any): Game {
  const c = event.competitions[0];
  const type = c.status?.type ?? {};
  let state: GameState = type.state === 'in' ? 'live' : type.state === 'post' ? 'final' : 'pre';
  let detail: string = state === 'pre' ? '' : (type.shortDetail ?? type.description ?? '');
  if (/POSTPONED|CANCELED|SUSPENDED|FORFEIT/.test(type.name ?? '')) {
    state = 'off';
    detail = type.description ?? 'Postponed';
  }
  const started = state === 'live' || state === 'final';
  const timeTbd = c.timeValid === false;
  const build = (which: string): GameSide => {
    const x = c.competitors.find((o: any) => o.homeAway === which) ?? {};
    const t = x.team ?? {};
    // Scoreboards call this `records`, team schedules `record`.
    const overall = (x.records ?? x.record)?.find((r: any) => r.type === 'total' || r.type === 'ytd');
    // Hockey schedules add points, as in "19-14-7, 45 PTS".
    const record = (overall?.summary ?? overall?.displayValue)?.split(',')[0];
    const built = side(
      teamById(league, String(t.id)),
      {
        name: t.shortDisplayName ?? t.displayName ?? 'TBD',
        abbr: t.abbreviation,
        logo: t.logo ?? t.logos?.[0]?.href,
      },
      started ? scoreOf(x.score) : null,
      started ? (x.linescores ?? []).map((l: any) => scoreOf(l)) : [],
    );
    return { ...built, record: record ?? null };
  };
  return {
    id: `espn-${league}-${event.id}`,
    league,
    start: timeTbd ? undecidedStart(event.date) : new Date(event.date).toISOString(),
    timeTbd,
    state,
    detail,
    home: build('home'),
    away: build('away'),
    venue: c.venue?.fullName ?? null,
    note: c.notes?.[0]?.headline ?? null,
    postseason: Number(event.season?.type ?? event.seasonType?.type) === 3 || Number(event.seasonType?.id) === 3,
    situation: state === 'live' && type.name !== 'STATUS_HALFTIME' ? parseSituation(c) : null,
  };
}

function parseStanding(league: LeagueId, entry: any): StandingRow | null {
  const team = teamById(league, entry.team.id);
  if (!team) return null;
  // College entries repeat stat names once per split; the first is the overall one.
  const stat = (name: string) => entry.stats.find((s: any) => s.name === name);
  const value = (name: string): number | null => stat(name)?.value ?? null;
  const overall = /^(\d+)-(\d+)(?:-(\d+))?/.exec(stat('overall')?.displayValue ?? '');
  const wins = overall ? Number(overall[1]) : (value('wins') ?? 0);
  const losses = overall ? Number(overall[2]) : (value('losses') ?? 0);
  const extra = overall?.[3] ? Number(overall[3]) : null;
  const other =
    league === 'nhl' ? (extra ?? value('otLosses') ?? 0) : league === 'nfl' ? (extra ?? value('ties') ?? 0) : null;
  const played = wins + losses + (other ?? 0);
  const perGame = league === 'nba' || league === 'ncaab';
  return {
    team,
    wins,
    losses,
    other,
    points: league === 'nhl' ? value('points') : null,
    pct: played ? (wins + (league === 'nfl' ? (other ?? 0) / 2 : 0)) / played : 0,
    scored: value(perGame ? 'avgPointsFor' : 'pointsFor'),
    allowed: value(perGame ? 'avgPointsAgainst' : 'pointsAgainst'),
    streak: stat('streak')?.displayValue ?? null,
    confRecord: stat('vs. Conf.')?.displayValue ?? null,
  };
}

const GROUP_NAMES: Record<string, string> = {
  offense: 'Offense',
  defense: 'Defense',
  specialTeam: 'Special teams',
  injuredReserveOrOut: 'Injured reserve',
  suspended: 'Suspended',
  practiceSquad: 'Practice squad',
};

function parseRoster(body: any): TeamRoster {
  const player = (a: any): RosterPlayer => ({
    id: a.id,
    name: a.displayName,
    jersey: a.jersey ?? null,
    position: a.position?.abbreviation ?? null,
    height: a.displayHeight ?? null,
    weight: a.displayWeight ?? null,
    age: a.age ?? null,
    headshot: a.headshot?.href ?? null,
  });
  const list: any[] = body.athletes ?? [];
  const groups: RosterGroup[] = list.some((g) => Array.isArray(g.items))
    ? list.map((g) => ({ name: GROUP_NAMES[g.position] ?? g.position, players: (g.items ?? []).map(player) }))
    : [{ name: 'Roster', players: list.map(player) }];
  const coach = body.coach?.[0];
  return {
    record: body.team?.recordSummary || null,
    standing: body.team?.standingSummary || null,
    coach: coach ? `${coach.firstName} ${coach.lastName}` : null,
    groups: groups.filter((g) => g.players.length),
  };
}

/** ESPN sends day/month/year. */
function birthDate(raw: string | undefined): string | undefined {
  const [day, month, year] = (raw ?? '').split('/').map(Number);
  if (!day || !month || !year) return raw;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
}

function parsePlayer(league: LeagueId, a: any): Player {
  const facts: [string, unknown][] = [
    ['Height', a.displayHeight],
    ['Weight', a.displayWeight],
    ['Age', a.age],
    ['Born', birthDate(a.displayDOB)],
    ['Birthplace', a.displayBirthPlace],
    ['College', a.college?.name ?? a.collegeTeam?.displayName],
    ['Experience', a.displayExperience],
    ['Draft', a.displayDraft],
    ['Status', a.status?.name],
  ];
  const team = a.team?.id ? teamById(league, String(a.team.id)) : null;
  return {
    id: a.id,
    league,
    name: a.displayName,
    jersey: a.jersey ?? null,
    position: a.position?.displayName ?? null,
    headshot: a.headshot?.href ?? null,
    team: team && { id: team.id, name: team.name, color: team.color },
    facts: facts
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .map(([label, v]) => ({ label, value: String(v) })),
    statsTitle: a.statsSummary?.displayName ?? null,
    stats: (a.statsSummary?.statistics ?? []).map((s: any) => ({
      label: s.shortDisplayName ?? s.displayName,
      value: s.displayValue,
      rank: s.rankDisplayValue ?? null,
    })),
  };
}
