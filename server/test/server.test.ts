import { describe, expect, it, vi } from 'vitest';
import type { BoxScore, Game, LeagueId, ScheduleResponse, ScoresResponse, StandingsResponse, TeamPage, TeamSchedule } from '../../shared/types.ts';
import { createApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { openDb } from '../src/db.ts';
import type { Http } from '../src/http.ts';
import { majorGames } from '../src/major.ts';
import { createMockHttp } from '../src/mock.ts';
import { parseTeamStats } from '../src/teamstats.ts';
import { LEAGUE_IDS } from '../src/leagues.ts';

vi.spyOn(console, 'warn').mockImplementation(() => {});

const NOW = Date.parse('2026-12-30T22:27:00Z');

function setup(options: { config?: Partial<Config>; http?: Http; now?: () => number } = {}) {
  const now = options.now ?? (() => NOW);
  const calls: string[] = [];
  const upstream = options.http ?? createMockHttp(now);
  const config: Config = {
    mock: true, port: 0, dataDir: ':memory:', webDir: 'does-not-exist',
    passcode: null, apiSportsKey: null, apiSportsDailyLimit: 100, ...options.config,
  };
  const { app } = createApp({
    config,
    db: openDb(':memory:'),
    now,
    http: (url, headers) => {
      calls.push(url);
      return upstream(url, headers);
    },
  });
  const get = async <T>(url: string) => (await app.inject(url)).json() as T;
  const apiCalls = () => calls.filter((c) => c.includes('api-sports.io'));
  return { app, get, calls, apiCalls };
}

const live = { mock: false, apiSportsKey: 'key', passcode: null };

describe('scores', () => {
  it.each(LEAGUE_IDS)('sections and orders %s games', async (league) => {
    const { get } = setup();
    const res = await get<ScoresResponse>(`/api/scores?league=${league}&tz=America/Denver`);
    expect(res.failed).toEqual([]);
    expect(res.today.some((g) => g.state === 'live')).toBe(true);
    const starts = (games: Game[]) => games.map((g) => g.start);
    expect(starts(res.today)).toEqual(starts(res.today).toSorted());
    expect(starts(res.future)).toEqual(starts(res.future).toSorted());
    expect(starts(res.past)).toEqual(starts(res.past).toSorted().reverse());
    // Denver is UTC-7, so whole local days run 07:00Z to 07:00Z.
    expect(starts(res.past).at(-1)! >= '2026-12-23T07:00:00.000Z').toBe(true);
    expect(starts(res.future).at(-1)! < '2027-01-07T07:00:00.000Z').toBe(true);
    for (const g of [...res.today, ...res.past]) {
      if (g.state !== 'final') continue;
      for (const s of [g.home, g.away]) expect(s.periods.reduce<number>((a, b) => a + (b ?? 0), 0)).toBe(s.score);
    }
  });

  it('includes the same weekday a week either side, in full', async () => {
    const event = (id: string, date: string) => ({
      id, date, season: { type: 2 },
      competitions: [{ status: { type: { state: 'pre' } }, competitors: [{ homeAway: 'home', team: { id: '13' } }, { homeAway: 'away', team: { id: '2' } }] }],
    });
    const events = [
      event('too-early', '2026-12-23T06:59:00Z'),
      event('first', '2026-12-23T07:00:00Z'),
      event('last', '2027-01-07T06:59:00Z'),
      event('too-late', '2027-01-07T07:00:00Z'),
    ];
    const { get } = setup({
      config: { ...live, apiSportsKey: null },
      http: async () => ({ status: 200, headers: new Headers(), body: { events } }),
    });
    const res = await get<ScoresResponse>('/api/scores?league=nba&tz=America/Denver');
    expect(res.past.map((g) => g.id)).toEqual(['espn-nba-first']);
    expect(res.future.map((g) => g.id)).toEqual(['espn-nba-last']);
  });

  it('filters by conference, Top 25, and favorites', async () => {
    const { app, get } = setup();
    const all = await get<ScoresResponse>('/api/scores?league=ncaaf');
    const top = await get<ScoresResponse>('/api/scores?league=ncaaf&conference=top25');
    expect(top.today.length).toBeGreaterThan(0);
    expect(top.today.length).toBeLessThan(all.today.length);
    expect(top.today.every((g) => g.home.rank || g.away.rank)).toBe(true);

    expect((await get<ScoresResponse>('/api/scores?league=favorites')).today).toEqual([]);
    await app.inject({ method: 'PUT', url: '/api/settings', payload: { favorites: ['nba:13', 'nba:999999', 'bogus'] } });
    expect(await get('/api/settings')).toMatchObject({ favorites: ['nba:13'] });
    const fav = await get<ScoresResponse>('/api/scores?league=favorites');
    const games = [...fav.today, ...fav.past, ...fav.future];
    expect(games.length).toBeGreaterThan(0);
    expect(games.every((g) => g.league === 'nba' && (g.home.teamId === '13' || g.away.teamId === '13'))).toBe(true);
  });
});

describe('live football', () => {
  it('reports possession, down and spot, except at halftime and around kickoffs', async () => {
    const event = (id: string, name: string, situation: object) => ({
      id, date: '2026-12-30T21:00Z',
      competitions: [{
        status: { type: { state: 'in', name } }, situation,
        competitors: [{ homeAway: 'home', team: { id: '61' }, score: '7' }, { homeAway: 'away', team: { id: '2' }, score: '3' }],
      }],
    });
    const drive = { possession: '2', shortDownDistanceText: '1st & Goal', possessionText: 'UGA 6' };
    const events = [
      event('1', 'STATUS_IN_PROGRESS', drive),
      event('2', 'STATUS_HALFTIME', drive),
      event('3', 'STATUS_IN_PROGRESS', { down: -1, yardLine: 65, distance: -1 }),
    ];
    const { get } = setup({
      config: { ...live, apiSportsKey: null },
      http: async (url) => ({ status: 200, headers: new Headers(), body: { events: url.includes('dates=20261230') ? events : [] } }),
    });
    const { today } = await get<ScoresResponse>('/api/scores?league=ncaaf');
    expect(today.map((g) => g.situation)).toEqual([{ possession: 'away', down: '1st & GOAL', spot: 'UGA 6' }, null, null]);
  });
});

describe('turn of the year', () => {
  it('lists each game once when the window touches two seasons', async () => {
    const mock = createMockHttp(() => NOW);
    // Both MLB seasons return the same games, as if the source ignored the season.
    const { get } = setup({ http: (url) => mock(url.replace('season=2027', 'season=2026')) });
    const res = await get<ScoresResponse>('/api/scores?league=mlb&tz=America/Denver');
    const ids = [...res.today, ...res.past, ...res.future].map((g) => g.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('records', () => {
  it('adds ESPN records to API-Sports games', async () => {
    const { get } = setup();
    const res = await get<ScoresResponse>('/api/scores?league=nhl');
    const sides = [...res.today, ...res.past, ...res.future].flatMap((g) => [g.home, g.away]);
    expect(res.past[0]!.id).toMatch(/^as-/);
    expect(sides.every((s) => /^\d+-\d+-\d+$/.test(s.record ?? ''))).toBe(true);
  });

  const nhlEvent = (id: string, date: string, state: string, extra: object = {}) => ({
    id, date,
    competitions: [{
      status: { type: { state } },
      competitors: [{ homeAway: 'home', team: { id: '1' }, score: '3', ...extra }, { homeAway: 'away', team: { id: '2' }, score: '2', ...extra }],
    }],
  });
  const nhlStandings = {
    standings: { season: 2027, entries: ['1', '2'].map((id) => ({ team: { id }, stats: [{ name: 'overall', displayValue: '20-10-0, 40 PTS' }] })) },
  };

  it('uses the record after each result, then the current one, but not for another season', async () => {
    const { get } = setup({
      config: { ...live, apiSportsKey: null },
      http: async (url) => {
        const body = url.includes('/standings') ? nhlStandings : {
          events: url.includes('/schedule') && url.includes('seasontype=2')
            ? [
                nhlEvent('1', '2026-10-10T23:00Z', 'post', { record: [{ type: 'home', displayValue: '9-9-9' }, { type: 'ytd', displayValue: '1-0-0, 2 PTS' }] }),
                nhlEvent('2', '2027-01-10T23:00Z', 'pre'),
                nhlEvent('3', '2027-10-10T23:00Z', 'pre'),
              ]
            : [],
        };
        return { status: 200, headers: new Headers(), body };
      },
    });
    const records = (games: Game[]) => games.map((g) => g.away.record);
    expect(records((await get<TeamSchedule>('/api/teams/nhl/1/schedule')).games)).toEqual(['1-0-0', '20-10-0', null]);
    const page = await get<TeamPage>('/api/teams/nhl/1');
    expect([page.record, records(page.recent), records(page.upcoming)]).toEqual(['20-10-0', ['1-0-0'], ['20-10-0', null]]);
  });

  it.each(LEAGUE_IDS)('gives %s team pages the same records as the full schedule', async (league) => {
    const { get } = setup();
    const id = league === 'ncaab' || league === 'ncaaf' ? '130' : '13';
    const page = await get<TeamPage>(`/api/teams/${league}/${id}`);
    const { games } = await get<TeamSchedule>(`/api/teams/${league}/${id}/schedule`);
    expect(page.recent[0]!.id).toMatch(/^as-/);
    const byStart = new Map(games.map((g) => [g.start, g]));
    for (const g of [...page.recent, ...page.upcoming]) {
      const other = byStart.get(g.start)!;
      expect([g.home.record, g.away.record]).toEqual([other.home.record, other.away.record]);
    }
    const own = page.recent.map((g) => (g.home.teamId === id ? g.home : g.away).record);
    expect(own[0]).toBe(page.record);
    expect(new Set(own).size).toBe(own.length);
  });

  it('still returns scores when ESPN is down', async () => {
    const mock = createMockHttp(() => NOW);
    const { get } = setup({
      http: async (url) => (url.includes('espn.com') ? { status: 500, headers: new Headers(), body: null } : mock(url)),
    });
    const res = await get<ScoresResponse>('/api/scores?league=nba');
    expect(res.failed).toEqual([]);
    expect(res.today[0]!.home).toMatchObject({ record: null });
  });
});

describe('college rankings', () => {
  // Team 150 climbs from 9th to 4th to 1st. The current poll came out on Monday, December 28.
  const polls: Record<string, [date: string, rank: number]> = { 1: ['2026-12-14', 9], 2: ['2026-12-21', 4], 3: ['2026-12-28', 1] };
  const http: Http = async (url) => {
    const body = (() => {
      const week = /weeks\/(\d+)\/rankings/.exec(url)?.[1];
      if (week) return { date: `${polls[week]![0]}T08:00Z`, ranks: [{ current: polls[week]![1], team: { $ref: 'http://x/teams/150?lang=en' } }] };
      if (url.includes('seasons/2027/rankings/1')) {
        // ESPN does not always list weeks in order.
        return { rankings: [2, 1, 3].map((n) => ({ $ref: `http://x/seasons/2027/types/2/weeks/${n}/rankings/1?lang=en` })) };
      }
      if (url.endsWith('/rankings')) {
        return { rankings: [{ name: 'AP Top 25', date: '2026-12-28T08:00Z', season: { year: 2027 }, ranks: [{ current: 1, team: { id: '150' } }] }] };
      }
      const day = /dates=(\d{4})(\d\d)(\d\d)/.exec(url);
      if (!day) return { events: [] };
      const date = `${day[1]}-${day[2]}-${day[3]}`;
      return {
        events: [{
          id: date.replaceAll('-', ''), date: `${date}T23:00:00Z`, season: { type: 2 },
          competitions: [{
            status: { type: { state: date < '2026-12-30' ? 'post' : 'pre' } },
            competitors: [{ homeAway: 'home', team: { id: '150' } }, { homeAway: 'away', team: { id: '153' } }],
          }],
        }],
      };
    })();
    return { status: 200, headers: new Headers(), body };
  };

  it('uses the poll in effect on the day of each game', async () => {
    const { get } = setup({ config: { ...live, apiSportsKey: null }, http });
    const res = await get<ScoresResponse>('/api/scores?league=ncaab');
    const ranks = Object.fromEntries([...res.past, ...res.today, ...res.future].map((g) => [g.start.slice(0, 10), g.home.rank]));
    expect(ranks).toMatchObject({ '2026-12-23': 4, '2026-12-27': 4, '2026-12-28': 1, '2026-12-30': 1, '2027-01-05': 1 });
    expect(res.past.every((g) => g.away.rank === null)).toBe(true);
  });

  it('leaves past games unranked rather than guess when old polls are unavailable', async () => {
    const { get } = setup({
      config: { ...live, apiSportsKey: null },
      http: (url) => (url.includes('sports.core') ? Promise.reject(new Error('down')) : http(url)),
    });
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    const res = await get<ScoresResponse>('/api/scores?league=ncaab');
    expect(res.past.find((g) => g.start.startsWith('2026-12-24'))!.home.rank).toBeNull();
    expect(res.today[0]!.home.rank).toBe(1);
  });
});

describe('box scores', () => {
  const urlFor = (g: Game) =>
    `/api/games/${g.league}/${g.id}/boxscore?${new URLSearchParams({ start: g.start, home: g.home.teamId!, away: g.away.teamId! })}`;

  it.each(LEAGUE_IDS)('finds %s statistics for an API-Sports game', async (league) => {
    const { get } = setup();
    const game = (await get<ScoresResponse>(`/api/scores?league=${league}`)).past[0]!;
    expect(game.id).toMatch(/^as-/);
    const box = await get<BoxScore>(urlFor(game));
    expect([box.away.name, box.home.name]).toEqual([game.away.name, game.home.name]);
    expect(box.stats.length).toBeGreaterThan(0);
    for (const table of [...box.away.tables, ...box.home.tables]) {
      expect(table.rows.length).toBeGreaterThan(0);
      expect(table.rows.every((r) => r.values.length === table.columns.length)).toBe(true);
    }
  });

  it('compares team stats by what their values mean', () => {
    const team = (stats: Record<string, string>) => ({ statistics: Object.entries(stats).map(([name, displayValue]) => ({ name, displayValue })) });
    const groups = parseTeamStats(
      'nfl',
      team({ rushingYards: '-4', thirdDownEff: '3-12', fourthDownEff: '0-0', possessionTime: '20:00', totalPenaltiesYards: '6-20', totalYards: '300', totalDrives: '9' }),
      team({ rushingYards: '80', thirdDownEff: '6-8', fourthDownEff: '0-1', possessionTime: '40:00', totalPenaltiesYards: '2-90', totalYards: '100' }),
    );
    const shares = Object.fromEntries(groups.flatMap((g) => g.rows).map((s) => [s.label, s.awayShare]));
    // Drives are missing for one team, so they are left out.
    expect(shares).toEqual({
      'Total yards': 0.75, 'Time of possession': 1200 / 3600, '3rd down': 0.25, '4th down': null, 'Rushing yards': 0, 'Penalties-yards': 0.75,
    });
  });

  it('tells doubleheader games apart by start time', async () => {
    const event = (id: string, date: string) => ({
      id, date, season: { type: 2 },
      competitions: [{ status: { type: { state: 'post' } }, competitors: [{ homeAway: 'home', team: { id: '10' } }, { homeAway: 'away', team: { id: '2' } }] }],
    });
    const { app, calls } = setup({
      http: async (url) => ({
        status: 200, headers: new Headers(),
        body: url.includes('scoreboard') ? { events: [event('111', '2026-08-10T17:05Z'), event('222', '2026-08-10T23:05Z')] } : {},
      }),
    });
    const res = await app.inject('/api/games/mlb/as-mlb-9/boxscore?start=2026-08-10T23:10:00Z&home=10&away=2');
    expect(calls.at(-1)).toContain('event=222');
    // This game has no statistics at all.
    expect(res.statusCode).toBe(404);
  });
});

describe('API-Sports quota', () => {
  it('serves repeat requests from cache', async () => {
    const { get, apiCalls } = setup({ config: live });
    await get('/api/scores?league=nba');
    const first = apiCalls().length;
    expect(first).toBeLessThanOrEqual(3);
    await get('/api/scores?league=nba');
    expect(apiCalls().length).toBe(first);
  });

  it('takes live scores from ESPN without spending quota', async () => {
    const { get, apiCalls } = setup({ config: live });
    const res = await get<ScoresResponse>('/api/scores?league=nba');
    const playing = res.today.filter((g) => g.state === 'live');
    expect(playing.length).toBeGreaterThan(0);
    expect(playing.every((g) => g.id.startsWith('espn-'))).toBe(true);
    expect(apiCalls().filter((c) => c.includes('date='))).toEqual([]);
  });

  it('switches live scores to API-Sports when ESPN goes down, instead of showing old ones', async () => {
    let time = NOW;
    let down = false;
    const mock = createMockHttp(() => time);
    const { get } = setup({
      config: live,
      now: () => time,
      http: async (url) => (down && url.includes('espn.com') ? { status: 500, headers: new Headers(), body: null } : mock(url)),
    });
    await get('/api/scores?league=nba');
    down = true;
    time += 5 * 60_000;
    const playing = (await get<ScoresResponse>('/api/scores?league=nba')).today.filter((g) => g.state === 'live');
    expect(playing.length).toBeGreaterThan(0);
    expect(playing.every((g) => g.id.startsWith('as-'))).toBe(true);
  });

  it.each([['up', 20], ['down', 100]] as const)('stays within the daily limit while polling all day with ESPN %s', async (espn, limit) => {
    let time = Date.parse('2026-12-30T00:01:00Z');
    const mock = createMockHttp(() => time);
    const { get, apiCalls } = setup({
      config: live,
      now: () => time,
      http: async (url) => (espn === 'down' && url.includes('espn.com') ? { status: 500, headers: new Headers(), body: null } : mock(url)),
    });
    while (time < Date.parse('2026-12-30T23:59:00Z')) {
      for (const league of ['nba', 'ncaab']) await get(`/api/scores?league=${league}`);
      time += 5 * 60_000;
    }
    expect(apiCalls().length).toBeLessThanOrEqual(limit);
    const res = await get<ScoresResponse>('/api/scores?league=nba');
    expect(res.today.length).toBeGreaterThan(0);
  }, 60_000);

  it('falls back to ESPN when the plan refuses the season, and stops asking', async () => {
    const mock = createMockHttp(() => NOW);
    const { get, apiCalls } = setup({
      config: live,
      http: async (url) =>
        url.includes('api-sports.io')
          ? { status: 200, headers: new Headers(), body: { errors: { plan: 'Free plans do not have access to this season.' }, response: [] } }
          : mock(url),
    });
    const res = await get<ScoresResponse>('/api/scores?league=nfl');
    expect(res.sources).toEqual(['espn']);
    expect(res.today.length).toBeGreaterThan(0);
    await get('/api/scores?league=nfl');
    expect(apiCalls().length).toBe(1);
    expect(await get('/api/status')).toMatchObject({ blocked: ['nfl 2026'] });
  });
});

describe('standings', () => {
  it.each(['nfl', 'nba', 'mlb', 'nhl', 'ncaab', 'ncaaf'] as LeagueId[])('returns every %s team once', async (league) => {
    const { get } = setup();
    const res = await get<StandingsResponse>(`/api/standings?league=${league}`);
    if (res.kind !== 'table') throw new Error('expected a table');
    const teams = (await get<{ teams: { league: string }[] }>('/api/meta')).teams.filter((t) => t.league === league);
    expect(new Set(res.rows.map((r) => r.team.id)).size).toBe(teams.length);
    expect(res.rows.length).toBe(teams.length);
    expect(res.rows.every((r) => r.wins + r.losses > 0)).toBe(true);
  });
});

describe('schedule', () => {
  it('shows major games plus every favorite game, once each', async () => {
    const { app, get } = setup();
    await app.inject({ method: 'PUT', url: '/api/settings', payload: { favorites: ['nfl:12'] } });
    const { entries } = await get<ScheduleResponse>('/api/schedule?month=2027-01');
    const notes = entries.filter((e) => e.reason === 'major').map((e) => e.game.note);
    expect(notes).toContain('NBA Finals - Game 1');
    expect(notes).not.toContain('Citrus Bowl');
    const wildCard = entries.filter((e) => e.game.note === 'AFC Wild Card Playoffs');
    expect(wildCard.map((e) => e.reason)).toEqual(['favorite']);
  });
});

describe('undecided postseason games', () => {
  it('keeps each one, on its Eastern date', async () => {
    const tbd = (id: string) => ({
      id, date: '2027-01-16T05:00Z', season: { type: 3 },
      competitions: [{
        timeValid: false, status: { type: { state: 'pre' } }, notes: [{ headline: 'Wild Card Playoffs' }],
        competitors: [{ homeAway: 'home', team: { id: '-1' } }, { homeAway: 'away', team: { id: '-2' } }],
      }],
    });
    const { get } = setup({
      config: { ...live, apiSportsKey: null },
      http: async (url) => ({
        status: 200, headers: new Headers(),
        body: { events: url.includes('nfl/scoreboard?dates=202701') ? [tbd('1'), tbd('2')] : [] },
      }),
    });
    const { entries } = await get<ScheduleResponse>('/api/schedule?month=2027-01');
    expect(entries.map((e) => e.game.start)).toEqual(['2027-01-16T17:00:00.000Z', '2027-01-16T17:00:00.000Z']);
  });
});

describe('majorGames', () => {
  let n = 0;
  const game = (league: LeagueId, note: string, winner?: 'A' | 'B'): Game => {
    const team = (teamId: string) => ({
      teamId, name: teamId, abbr: teamId, logo: '', periods: [], rank: null, record: null, score: winner ? (winner === teamId ? 1 : 0) : null,
    });
    n += 1;
    return {
      id: String(n), league, note, postseason: true, state: winner ? 'final' : 'pre', detail: '', timeTbd: false, venue: null, situation: null,
      start: new Date(NOW + n * 86_400_000).toISOString(), home: team('A'), away: team('B'),
    };
  };
  const notes = (league: LeagueId, games: Game[]) => majorGames(league, games).map((g) => g.note);

  it('includes conference finals games only once a team can clinch', () => {
    expect(
      notes('nba', [
        game('nba', 'East Finals - Game 1', 'A'), game('nba', 'East Finals - Game 2', 'A'), game('nba', 'East Finals - Game 3', 'B'),
        game('nba', 'East Finals - Game 4', 'A'), game('nba', 'East Finals - Game 5'),
      ]),
    ).toEqual(['East Finals - Game 5']);
  });

  it('includes deciding games of any round and whole championship series', () => {
    expect(notes('nba', [game('nba', 'East 1st Round - Game 6'), game('nba', 'East 1st Round - Game 7')])).toEqual(['East 1st Round - Game 7']);
    expect(notes('mlb', [game('mlb', 'NLWC - Game 2'), game('mlb', 'NLWC - Game 3'), game('mlb', 'ALDS - Game 4'), game('mlb', 'ALDS - Game 5'), game('mlb', 'World Series - Game 1')])).toEqual(
      ['NLWC - Game 3', 'ALDS - Game 5', 'World Series - Game 1'],
    );
    expect(notes('nhl', [game('nhl', 'West Final - Game 1'), game('nhl', 'Stanley Cup Final - Game 1')])).toEqual(['Stanley Cup Final - Game 1']);
  });

  it('rejects exhibitions and lesser tournaments', () => {
    expect(notes('nfl', [game('nfl', 'Pro Bowl Games'), game('nfl', 'AFC Championship')])).toEqual(['AFC Championship']);
    expect(
      notes('ncaab', [
        game('ncaab', 'NIT - Semifinal'), game('ncaab', 'College Basketball Crown Championship Game'),
        game('ncaab', "NCAA Men's Basketball Championship - Midwest Region - Elite 8"),
        game('ncaab', "NCAA Men's Basketball Championship - Final Four"),
      ]),
    ).toEqual(["NCAA Men's Basketball Championship - Final Four"]);
  });
});

describe('team and player pages', () => {
  it('returns a whole season in order, with a fresh score for a game under way', async () => {
    const event = (id: string, date: string, state: string, score?: string) => ({
      id, date,
      competitions: [{
        status: { type: { state } },
        competitors: [{ homeAway: 'home', team: { id: '2' }, score }, { homeAway: 'away', team: { id: '13' }, score }],
      }],
    });
    const { get } = setup({
      config: { ...live, apiSportsKey: null },
      http: async (url) => {
        const events =
          url.includes('/schedule') && url.includes('season=2027&seasontype=2')
            ? [event('3', '2027-04-01T23:00Z', 'pre'), event('2', '2026-12-30T21:00Z', 'pre'), event('1', '2026-10-22T23:00Z', 'post', '100')]
            : url.includes('/scoreboard?dates=20261230') ? [event('2', '2026-12-30T21:00Z', 'in', '55')] : [];
        return { status: 200, headers: new Headers(), body: { events } };
      },
    });
    const { season, games } = await get<TeamSchedule>('/api/teams/nba/2/schedule');
    expect(season).toBe('2026-27');
    expect(games.map((g) => [g.id, g.state, g.home.score])).toEqual([
      ['espn-nba-1', 'final', 100], ['espn-nba-2', 'live', 55], ['espn-nba-3', 'pre', null],
    ]);
  });

  it('links a roster player to a profile', async () => {
    const { get } = setup();
    const page = await get<TeamPage>('/api/teams/nhl/1');
    const player = page.roster[0]!.players[0]!;
    expect(await get(`/api/players/nhl/${player.id}`)).toMatchObject({ name: player.name, team: { id: '1' } });
  });
});

describe('passcode', () => {
  it('guards the API, accepts the right code, and locks out guessing', async () => {
    const { app } = setup({ config: { passcode: 'open sesame' } });
    const login = (passcode: string) => app.inject({ method: 'POST', url: '/api/login', payload: { passcode } });
    expect((await app.inject('/api/settings')).statusCode).toBe(401);
    expect((await login('nope')).statusCode).toBe(401);

    const ok = await login('open sesame');
    const cookies = { blitz_session: ok.cookies[0]!.value };
    expect((await app.inject({ url: '/api/settings', cookies })).statusCode).toBe(200);
    const forged = { blitz_session: `${NOW + 1e12}.${cookies.blitz_session.split('.')[1]}` };
    expect((await app.inject({ url: '/api/settings', cookies: forged })).statusCode).toBe(401);

    for (let i = 0; i < 8; i++) await login('nope');
    expect((await login('open sesame')).statusCode).toBe(429);
  });
});
