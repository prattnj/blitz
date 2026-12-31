// A stand-in for API-Sports and ESPN. It answers the same URLs with the same JSON
// shapes, so everything above the HTTP layer behaves exactly as it does in production.
// Games are generated from the date, and live games progress with the clock.
import type { LeagueId, Team } from '../../shared/types.ts';
import { DAY, HOUR } from './cache.ts';
import { teamById, teamsIn } from './catalog.ts';
import type { Http } from './http.ts';
import { espnSeason, LEAGUES, LEAGUE_IDS } from './leagues.ts';
import { addDays, dayRange, easternDay } from './time.ts';

type Random = () => number;

function random(seed: string): Random {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T>(r: Random, items: readonly T[]): T => items[Math.floor(r() * items.length)]!;
const int = (r: Random, min: number, max: number) => min + Math.floor(r() * (max - min + 1));
function shuffle<T>(r: Random, items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

const SPORT: Record<LeagueId, { perDay: number; hours: number; points: number[]; overtime: number }> = {
  nfl: { perDay: 8, hours: 3.2, points: [0, 0, 3, 7, 7, 10, 14], overtime: 3 },
  ncaaf: { perDay: 12, hours: 3.4, points: [0, 3, 7, 7, 10, 14], overtime: 7 },
  nba: { perDay: 8, hours: 2.8, points: [21, 24, 26, 28, 30, 33, 36], overtime: 11 },
  ncaab: { perDay: 28, hours: 2.8, points: [26, 29, 32, 35, 38, 42], overtime: 9 },
  mlb: { perDay: 10, hours: 3, points: [0, 0, 0, 0, 0, 1, 1, 2, 3], overtime: 1 },
  nhl: { perDay: 8, hours: 2.8, points: [0, 0, 1, 1, 2], overtime: 1 },
};
const PAST_DAYS = 45;
const FUTURE_DAYS = 60;

interface MockGame {
  id: number;
  league: LeagueId;
  start: number;
  home: Team;
  away: Team;
  periods: { home: number; away: number }[];
  note: string | null;
}

interface Special {
  league: LeagueId;
  offset: number;
  home: string;
  away: string;
  note: string;
  homeWins?: boolean;
}

// Postseason games around today, so the Schedule screen has something to show in any month.
// A few are deliberately minor and should be filtered out.
const SPECIALS: Special[] = [
  { league: 'nfl', offset: 9, home: '12', away: '2', note: 'AFC Wild Card Playoffs' },
  { league: 'nfl', offset: 10, home: '21', away: '9', note: 'NFC Wild Card Playoffs' },
  { league: 'nfl', offset: 38, home: '12', away: '21', note: 'Super Bowl' },
  { league: 'ncaaf', offset: 2, home: '61', away: '194', note: 'College Football Playoff Semifinal at the Rose Bowl' },
  { league: 'ncaaf', offset: 3, home: '333', away: '251', note: 'Citrus Bowl' },
  { league: 'ncaaf', offset: 11, home: '61', away: '87', note: 'College Football Playoff National Championship' },
  { league: 'ncaab', offset: 5, home: '150', away: '153', note: "NCAA Men's Basketball Championship - South Region - 1st Round" },
  { league: 'ncaab', offset: 14, home: '150', away: '2305', note: "NCAA Men's Basketball Championship - Final Four" },
  { league: 'ncaab', offset: 16, home: '150', away: '41', note: "NCAA Men's Basketball Championship - National Championship" },
  { league: 'nba', offset: -5, home: '13', away: '9', note: 'West Finals - Game 1', homeWins: true },
  { league: 'nba', offset: -3, home: '13', away: '9', note: 'West Finals - Game 2', homeWins: true },
  { league: 'nba', offset: -1, home: '9', away: '13', note: 'West Finals - Game 3', homeWins: false },
  { league: 'nba', offset: 1, home: '9', away: '13', note: 'West Finals - Game 4' },
  { league: 'nba', offset: 4, home: '2', away: '18', note: 'East Semifinals - Game 7' },
  { league: 'nba', offset: 12, home: '2', away: '13', note: 'NBA Finals - Game 1' },
  { league: 'nba', offset: 15, home: '2', away: '13', note: 'NBA Finals - Game 2' },
  { league: 'nhl', offset: 6, home: '1', away: '10', note: 'East 1st Round - Game 2' },
  { league: 'nhl', offset: 13, home: '1', away: '17', note: 'Stanley Cup Final - Game 1' },
  { league: 'mlb', offset: 7, home: '10', away: '2', note: 'ALDS - Game 5' },
  { league: 'mlb', offset: 17, home: '19', away: '10', note: 'World Series - Game 1' },
];

const REGULATION = (league: LeagueId) => LEAGUES[league].periods;

function makeGame(league: LeagueId, id: number, start: number, home: Team, away: Team, special?: Special): MockGame {
  const r = random(`game:${league}:${id}`);
  const { points, overtime } = SPORT[league];
  const periods = Array.from({ length: REGULATION(league) }, () => ({ home: pick(r, points), away: pick(r, points) }));
  const total = (side: 'home' | 'away') => periods.reduce((sum, p) => sum + p[side], 0);
  if (total('home') === total('away')) {
    periods.push(r() < 0.5 ? { home: overtime, away: 0 } : { home: 0, away: overtime });
  }
  if (special?.homeWins !== undefined && total('home') > total('away') !== special.homeWins) {
    for (const p of periods) [p.home, p.away] = [p.away, p.home];
  }
  return { id, league, start, home, away, periods, note: special?.note ?? null };
}

function gamesOn(league: LeagueId, day: string, now: number): MockGame[] {
  const today = easternDay(now);
  const midnight = Date.parse(`${day}T05:00:00Z`);
  const r = random(`day:${league}:${day}`);
  const base = LEAGUE_IDS.indexOf(league) * 10_000_000 + Math.floor(midnight / DAY) * 100;
  const teams = shuffle(r, teamsIn(league));
  // Today has a game starting every three hours, so something is always live.
  const slots = day === today ? [0, 3, 6, 9, 12, 15, 18, 21] : [13, 16, 19, 20.5, 22];
  const footballDay = [0, 1, 4, 6].includes(new Date(midnight).getUTCDay());
  const count = league === 'nfl' && day !== today && !footballDay ? 0 : SPORT[league].perDay;

  const games: MockGame[] = [];
  for (let i = 0; i < count; i++) {
    games.push(makeGame(league, base + i, midnight + slots[i % slots.length]! * HOUR, teams[i * 2]!, teams[i * 2 + 1]!));
  }
  SPECIALS.forEach((s, i) => {
    if (s.league !== league || addDays(today, s.offset) !== day) return;
    const home = teamById(league, s.home);
    const away = teamById(league, s.away);
    if (home && away) games.push(makeGame(league, base + 60 + i, midnight + 20 * HOUR, home, away, s));
  });
  return games;
}

const inSeason = (day: string, now: number) =>
  day >= addDays(easternDay(now), -PAST_DAYS) && day <= addDays(easternDay(now), FUTURE_DAYS);
const gamesBetween = (league: LeagueId, from: string, to: string, now: number) =>
  dayRange(from, to).filter((d) => inSeason(d, now)).flatMap((d) => gamesOn(league, d, now));

interface Progress {
  state: 'pre' | 'in' | 'post';
  /** Zero-based current period. */
  period: number;
  clock: string;
  periods: { home: number; away: number }[];
}

function progress(game: MockGame, now: number): Progress {
  const elapsed = (now - game.start) / (SPORT[game.league].hours * HOUR);
  if (elapsed < 0) return { state: 'pre', period: 0, clock: '', periods: [] };
  if (elapsed >= 1) return { state: 'post', period: game.periods.length - 1, clock: '0:00', periods: game.periods };
  const position = elapsed * game.periods.length;
  const period = Math.floor(position);
  const done = position - period;
  const current = game.periods[period]!;
  const basketball = LEAGUES[game.league].host === 'basketball';
  const partial = (v: number) => (basketball ? Math.round(v * done) : done > 0.5 ? v : 0);
  const length = { nfl: 15, ncaaf: 15, nba: 12, ncaab: 20, nhl: 20, mlb: 0 }[game.league] * 60;
  const left = Math.floor(length * (1 - done));
  return {
    state: 'in',
    period,
    clock: length ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : '',
    periods: [...game.periods.slice(0, period), { home: partial(current.home), away: partial(current.away) }],
  };
}

const sum = (p: Progress, side: 'home' | 'away') => p.periods.reduce((total, x) => total + x[side], 0);

// ---------------------------------------------------------------- API-Sports

function apiSportsGame(game: MockGame, now: number) {
  const { league } = game;
  const { host, apiSportsId, name, season } = LEAGUES[league];
  const p = progress(game, now);
  const regulation = REGULATION(league);
  const overtime = p.period >= regulation;
  const short =
    p.state === 'pre' ? 'NS'
    : p.state === 'post' ? (overtime && host !== 'baseball' ? 'AOT' : 'FT')
    : host === 'baseball' ? `IN${p.period + 1}`
    : overtime ? 'OT'
    : `${host === 'hockey' ? 'P' : 'Q'}${p.period + 1}`;
  const status = { short, long: short, timer: p.state === 'in' ? p.clock || null : null };
  const team = (t: Team) => ({ id: Number(t.id), name: t.name, logo: t.logo });
  const teams = { home: team(game.home), away: team(game.away) };
  const leagueInfo = { id: apiSportsId, name, season: season(new Date(game.start)), logo: '' };
  const at = (i: number, side: 'home' | 'away') => p.periods[i]?.[side] ?? null;
  const total = (side: 'home' | 'away') => (p.state === 'pre' ? null : sum(p, side));
  const iso = new Date(game.start).toISOString();
  const timestamp = game.start / 1000;

  if (host === 'american-football') {
    const scores = (side: 'home' | 'away') => ({
      quarter_1: at(0, side), quarter_2: at(1, side), quarter_3: at(2, side), quarter_4: at(3, side),
      overtime: at(4, side), total: total(side),
    });
    return {
      game: {
        id: game.id,
        stage: game.note ? 'Post Season' : 'Regular Season',
        week: game.note ?? 'Week 17',
        date: { timezone: 'America/New_York', date: iso.slice(0, 10), time: iso.slice(11, 16), timestamp },
        venue: { name: `${game.home.location} Stadium`, city: game.home.location },
        status,
      },
      league: leagueInfo,
      teams,
      scores: { home: scores('home'), away: scores('away') },
    };
  }

  const flat = { id: game.id, date: iso, time: iso.slice(11, 16), timestamp, timezone: 'America/New_York', stage: null, week: null, status, league: leagueInfo, teams };
  if (host === 'basketball') {
    const scores = (side: 'home' | 'away') => ({
      quarter_1: at(0, side), quarter_2: at(1, side), quarter_3: regulation > 2 ? at(2, side) : null,
      quarter_4: regulation > 2 ? at(3, side) : null, over_time: at(regulation, side), total: total(side),
    });
    return { ...flat, scores: { home: scores('home'), away: scores('away') } };
  }
  if (host === 'baseball') {
    const scores = (side: 'home' | 'away') => ({
      hits: null,
      errors: null,
      innings: { ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => [i + 1, at(i, side)])), extra: at(9, side) },
      total: total(side),
    });
    return { ...flat, scores: { home: scores('home'), away: scores('away') } };
  }
  const line = (i: number) => (p.periods[i] ? `${p.periods[i].home}-${p.periods[i].away}` : null);
  return {
    ...flat,
    scores: { home: total('home'), away: total('away') },
    periods: { first: line(0), second: line(1), third: line(2), overtime: line(3), penalties: null },
  };
}

const SEASON_GAMES: Record<LeagueId, number> = { nfl: 15, ncaaf: 12, nba: 34, ncaab: 13, mlb: 162, nhl: 37 };

function recordOf(team: Team) {
  const r = random(`record:${team.league}:${team.id}`);
  const played = SEASON_GAMES[team.league];
  const wins = Math.round(played * (0.2 + r() * 0.6));
  const overtimeLosses = team.league === 'nhl' ? Math.min(int(r, 1, 6), played - wins) : 0;
  const losses = played - wins - overtimeLosses;
  const average = { nfl: 23, ncaaf: 28, nba: 114, ncaab: 74, mlb: 4.4, nhl: 3.1 }[team.league];
  const scored = Math.round(played * average * (0.92 + r() * 0.16));
  const allowed = Math.round(scored * (1 - (wins / played - 0.5) * 0.25));
  const confWins = Math.round(8 * (wins / played));
  return { played, wins, losses, overtimeLosses, scored, allowed, confWins, streak: `${r() < 0.5 ? 'W' : 'L'}${int(r, 1, 5)}` };
}

function apiSportsStandings(league: LeagueId) {
  const { host, apiSportsId, name } = LEAGUES[league];
  const teams = teamsIn(league)
    .map((t) => ({ t, rec: recordOf(t) }))
    .sort((a, b) => b.rec.wins - a.rec.wins);
  const info = { id: apiSportsId, name };
  const teamInfo = (t: Team) => ({ id: Number(t.id), name: t.name, logo: t.logo });
  if (host === 'american-football') {
    return teams.map(({ t, rec }, i) => ({
      league: info, conference: t.conference, division: t.division, position: i + 1, team: teamInfo(t),
      won: rec.wins, lost: rec.losses, ties: 0,
      points: { for: rec.scored, against: rec.allowed, difference: rec.scored - rec.allowed },
      records: { home: null, road: null, conference: `${rec.confWins}-${8 - rec.confWins}`, division: null },
      streak: rec.streak,
    }));
  }
  // The real API repeats each team under its conference and its division.
  const group = (label: (t: Team) => string | null) => [
    teams.map(({ t, rec }, i) => {
      const goals = { for: rec.scored, against: rec.allowed };
      const win = { total: rec.wins, percentage: (rec.wins / rec.played).toFixed(3) };
      const lose = { total: rec.losses, percentage: (rec.losses / rec.played).toFixed(3) };
      const base = { position: i + 1, stage: `${name} - Regular Season`, group: { name: label(t) }, team: teamInfo(t), league: info };
      return host === 'hockey'
        ? {
            ...base,
            games: { played: rec.played, win, win_overtime: { total: 0 }, lose, lose_overtime: { total: rec.overtimeLosses } },
            goals,
            points: rec.wins * 2 + rec.overtimeLosses,
          }
        : { ...base, games: { played: rec.played, win, lose }, points: goals };
    }),
  ];
  return [...group((t) => t.conference), ...group((t) => t.division)];
}

function apiSports(url: URL, now: number) {
  const host = url.hostname.split('.')[1];
  const q = url.searchParams;
  const leagues = LEAGUE_IDS.filter((l) => LEAGUES[l].host === host && (!q.has('league') || LEAGUES[l].apiSportsId === Number(q.get('league'))));
  const today = easternDay(now);
  let response: unknown[] = [];
  if (url.pathname === '/games') {
    const day = q.get('date');
    const [from, to] = day ? [day, day] : [addDays(today, -PAST_DAYS), addDays(today, FUTURE_DAYS)];
    const season = q.get('season');
    response = leagues
      .flatMap((l) => gamesBetween(l, from, to, now))
      .filter((g) => !season || LEAGUES[g.league].season(new Date(g.start)) === season)
      .map((g) => apiSportsGame(g, now));
  } else if (url.pathname === '/standings') {
    response = apiSportsStandings(leagues[0]!);
  }
  return { get: url.pathname.slice(1), parameters: Object.fromEntries(q), errors: [], results: response.length, response };
}

// ---------------------------------------------------------------------- ESPN

const espnTeam = (t: Team) => ({
  id: t.id, location: t.location, name: t.name, abbreviation: t.abbr, displayName: t.name, shortDisplayName: t.shortName, logo: t.logo,
});

/** A team's record once `game` is over, or its current one. Works back from the standings. */
function recordAt(team: Team, game: MockGame, results: MockGame[]): string {
  const { wins, losses, overtimeLosses } = recordOf(team);
  const later = results.filter((g) => g.start > game.start && (g.home.id === team.id || g.away.id === team.id));
  const won = later.filter((g) => {
    const margin = g.periods.reduce((total, p) => total + p.home - p.away, 0);
    return margin > 0 === (g.home.id === team.id);
  }).length;
  const parts = [Math.max(0, wins - won), Math.max(0, losses - (later.length - won))];
  return [...parts, ...(team.league === 'nhl' ? [overtimeLosses] : [])].join('-');
}

/** A new down every half minute. */
function situationOf(game: MockGame, now: number) {
  const r = random(`situation:${game.id}:${Math.floor(now / 30_000)}`);
  const [offense, defense] = r() < 0.5 ? [game.home, game.away] : [game.away, game.home];
  const toGoal = int(r, 1, 80);
  const distance = int(r, 1, 10);
  return {
    possession: offense.id,
    shortDownDistanceText: `${pick(r, ['1st', '2nd', '3rd', '4th'])} & ${distance >= toGoal ? 'Goal' : distance}`,
    possessionText: toGoal === 50 ? '50' : toGoal > 50 ? `${offense.abbr} ${100 - toGoal}` : `${defense.abbr} ${toGoal}`,
  };
}

function espnEvent(game: MockGame, now: number, results: MockGame[] = []) {
  const p = progress(game, now);
  const overtime = p.period >= REGULATION(game.league);
  const names = { pre: 'STATUS_SCHEDULED', in: 'STATUS_IN_PROGRESS', post: 'STATUS_FINAL' };
  const ordinal = ['1st', '2nd', '3rd'][p.period] ?? `${p.period + 1}th`;
  const shortDetail =
    p.state === 'pre' ? 'Scheduled' : p.state === 'post' ? (overtime ? 'Final/OT' : 'Final') : [p.clock, overtime ? 'OT' : ordinal].filter(Boolean).join(' - ');
  const competitor = (side: 'home' | 'away') => ({
    id: game[side].id,
    homeAway: side,
    team: espnTeam(game[side]),
    score: String(sum(p, side)),
    records: [{ name: 'overall', type: 'total', summary: recordAt(game[side], game, results) }],
    linescores: p.periods.map((x, i) => ({ value: x[side], displayValue: String(x[side]), period: i + 1 })),
  });
  return {
    id: String(game.id),
    date: new Date(game.start).toISOString(),
    name: `${game.away.name} at ${game.home.name}`,
    season: { year: new Date(game.start).getUTCFullYear(), type: game.note ? 3 : 2 },
    competitions: [
      {
        id: String(game.id),
        date: new Date(game.start).toISOString(),
        timeValid: true,
        venue: { fullName: `${game.home.location} Arena` },
        competitors: [competitor('home'), competitor('away')],
        notes: game.note ? [{ type: 'event', headline: game.note }] : [],
        ...(p.state === 'in' && LEAGUES[game.league].host === 'american-football' && { situation: situationOf(game, now) }),
        status: { displayClock: p.clock, period: p.period + 1, type: { name: names[p.state], state: p.state, completed: p.state === 'post', shortDetail } },
      },
    ],
  };
}

function espnScoreboard(league: LeagueId, dates: string, now: number) {
  const month = `${dates.slice(0, 4)}-${dates.slice(4, 6)}`;
  const [from, to] = dates.length === 8 ? [`${month}-${dates.slice(6)}`, `${month}-${dates.slice(6)}`] : [`${month}-01`, `${month}-31`];
  const end = dates.length === 8 ? to : addDays(addDays(`${month}-28`, 4).slice(0, 8) + '01', -1);
  const results = gamesBetween(league, from, easternDay(now), now).filter((g) => progress(g, now).state === 'post');
  return { events: gamesBetween(league, from, end, now).map((g) => espnEvent(g, now, results)) };
}

function espnStandings(league: LeagueId, now: number) {
  const children = [...Map.groupBy(teamsIn(league), (t) => t.conference)].map(([name, teams]) => ({
    name,
    standings: {
      season: espnSeason(league, new Date(now)),
      entries: teams.map((t) => {
        const r = recordOf(t);
        const stat = (key: string, value: number | null, displayValue = String(value)) => ({ name: key, value, displayValue });
        return {
          team: espnTeam(t),
          stats: [
            stat('wins', r.wins),
            stat('losses', r.losses),
            stat('pointsFor', r.scored),
            stat('pointsAgainst', r.allowed),
            stat('avgPointsFor', r.scored / r.played),
            stat('avgPointsAgainst', r.allowed / r.played),
            stat('streak', null, r.streak),
            stat('overall', null, `${r.wins}-${r.losses}${league === 'nhl' ? `-${r.overtimeLosses}` : ''}`),
            stat('vs. Conf.', null, `${r.confWins}-${8 - r.confWins}`),
          ],
        };
      }),
    },
  }));
  return { children };
}

const POWER = /SEC|Southeastern|Big Ten|Big 12|Atlantic Coast|Big East/;

/** Release dates of recent polls, oldest first: Sundays for football, Mondays for basketball. */
function pollDates(league: LeagueId, now: number): string[] {
  const today = easternDay(now);
  const weekday = league === 'ncaaf' ? 0 : 1;
  return dayRange(addDays(today, -PAST_DAYS - 7), today).filter((d) => new Date(`${d}T12:00:00Z`).getUTCDay() === weekday);
}

/** The order shuffles a little every week. */
function top25(league: LeagueId, date: string) {
  return teamsIn(league)
    .filter((t) => POWER.test(t.conference))
    .map((t) => ({ t, rec: recordOf(t), form: recordOf(t).wins + random(`poll:${date}:${t.id}`)() * 2 }))
    .sort((a, b) => b.form - a.form)
    .slice(0, 25);
}

function espnPollHistory(league: LeagueId, path: string, now: number) {
  const season = Number(/seasons\/(\d+)/.exec(path)?.[1]);
  const dates = pollDates(league, now).filter((d) => espnSeason(league, new Date(`${d}T12:00:00Z`)) === season);
  const base = `http://sports.core.api.espn.com${path.split('/seasons/')[0]}/seasons/${season}`;
  const week = /weeks\/(\d+)/.exec(path)?.[1];
  if (!week) return { id: '1', name: 'AP Top 25', rankings: dates.map((_, i) => ({ $ref: `${base}/types/2/weeks/${i + 1}/rankings/1?lang=en` })) };
  const date = dates[Number(week) - 1];
  return date
    ? { name: 'AP Top 25', date: `${date}T08:00Z`, ranks: top25(league, date).map(({ t }, i) => ({ current: i + 1, team: { $ref: `${base}/teams/${t.id}?lang=en` } })) }
    : null;
}

function espnRankings(league: LeagueId, now: number) {
  const dates = pollDates(league, now);
  const date = dates.at(-1)!;
  const before = top25(league, dates.at(-2)!).map(({ t }) => t.id);
  return {
    rankings: [
      {
        name: 'AP Top 25',
        type: 'ap',
        date: `${date}T08:00Z`,
        season: { year: espnSeason(league, new Date(`${date}T12:00:00Z`)) },
        ranks: top25(league, date).map(({ t, rec }, i) => ({
          current: i + 1,
          previous: before.indexOf(t.id) + 1,
          points: 1550 - i * 55,
          recordSummary: `${rec.wins}-${rec.losses}`,
          team: espnTeam(t),
        })),
      },
    ],
  };
}

const FIRST = ['Marcus', 'Jalen', 'Tyler', 'Andre', 'Cole', 'Devin', 'Isaiah', 'Mason', 'Trey', 'Owen', 'Luis', 'Caleb', 'Darius', 'Eli', 'Nate', 'Victor', 'Xavier', 'Ryan', 'Mateo', 'Grant'];
const LAST = ['Walker', 'Hayes', 'Bennett', 'Coleman', 'Rivera', 'Foster', 'Sullivan', 'Brooks', 'Ramirez', 'Chandler', 'Pierce', 'Dawson', 'Okafor', 'Lindgren', 'Marsh', 'Vaughn', 'Whitfield', 'Novak', 'Delgado', 'Tanner'];

type Position = [abbr: string, name: string];
const FOOTBALL: Record<string, Position[]> = {
  offense: [['QB', 'Quarterback'], ['RB', 'Running Back'], ['WR', 'Wide Receiver'], ['WR', 'Wide Receiver'], ['TE', 'Tight End'], ['OT', 'Offensive Tackle'], ['G', 'Guard'], ['C', 'Center']],
  defense: [['DE', 'Defensive End'], ['DT', 'Defensive Tackle'], ['LB', 'Linebacker'], ['LB', 'Linebacker'], ['CB', 'Cornerback'], ['S', 'Safety']],
  specialTeam: [['PK', 'Place Kicker'], ['P', 'Punter']],
};
const HOOPS: Record<string, Position[]> = {
  Roster: Array.from({ length: 14 }, (_, i): Position => [['G', 'Guard'], ['F', 'Forward'], ['C', 'Center']][i % 3] as Position),
};
const ROSTERS: Record<LeagueId, Record<string, Position[]>> = {
  nfl: FOOTBALL,
  ncaaf: FOOTBALL,
  nba: HOOPS,
  ncaab: HOOPS,
  mlb: {
    Pitchers: Array.from({ length: 9 }, (): Position => ['P', 'Pitcher']),
    Catchers: [['C', 'Catcher'], ['C', 'Catcher']],
    Infielders: [['1B', 'First Base'], ['2B', 'Second Base'], ['3B', 'Third Base'], ['SS', 'Shortstop']],
    Outfielders: [['LF', 'Left Field'], ['CF', 'Center Field'], ['RF', 'Right Field']],
  },
  nhl: {
    Centers: Array.from({ length: 4 }, (): Position => ['C', 'Center']),
    Wings: Array.from({ length: 8 }, (_, i): Position => (i % 2 ? ['RW', 'Right Wing'] : ['LW', 'Left Wing'])),
    Defense: Array.from({ length: 6 }, (): Position => ['D', 'Defense']),
    Goalies: [['G', 'Goaltender'], ['G', 'Goaltender']],
  },
};
const STATS: Record<LeagueId, string[]> = {
  nfl: ['Yards', 'Touchdowns', 'First downs'], ncaaf: ['Yards', 'Touchdowns', 'First downs'],
  nba: ['PTS', 'REB', 'AST'], ncaab: ['PTS', 'REB', 'AST'], mlb: ['HR', 'RBI', 'SB'], nhl: ['Goals', 'Assists', 'Points'],
};

/** Athlete ids encode the team, so a player page can be rebuilt from the id alone. */
function athlete(league: LeagueId, team: Team, index: number, position: Position) {
  const r = random(`player:${league}:${team.id}:${index}`);
  const inches = int(r, 70, 82);
  const age = int(r, LEAGUES[league].college ? 18 : 21, LEAGUES[league].college ? 23 : 37);
  const first = pick(r, FIRST);
  const last = pick(r, LAST);
  return {
    id: String(Number(team.id) * 1000 + index),
    firstName: first,
    lastName: last,
    displayName: `${first} ${last}`,
    jersey: String(int(r, 1, 98)),
    displayHeight: `${Math.floor(inches / 12)}' ${inches % 12}"`,
    displayWeight: `${int(r, 180, 290)} lbs`,
    age,
    position: { abbreviation: position[0], displayName: position[1] },
  };
}

function rosterOf(league: LeagueId, team: Team) {
  let index = 0;
  return Object.entries(ROSTERS[league]).map(([position, spots]) => ({
    position,
    items: spots.map((spot) => athlete(league, team, index++, spot)),
  }));
}

const BOX_COLUMNS: Record<string, string> = {
  passing: 'C/ATT,YDS,AVG,TD,INT', rushing: 'CAR,YDS,AVG,TD,LONG', receiving: 'REC,YDS,AVG,TD,LONG', defensive: 'TOT,SOLO,SACKS,TFL,PD', interceptions: 'INT,YDS,TD',
  batting: 'H-AB,AB,R,H,RBI,HR,BB,K,AVG', pitching: 'IP,H,R,ER,BB,K,HR,ERA',
  forwards: 'BS,HT,+/-,TOI,G,A,S,PIM', defenses: 'BS,HT,+/-,TOI,G,A,S,PIM', goalies: 'GA,SA,SV,SV%,TOI,PIM',
  basketball: 'MIN,PTS,FG,3PT,FT,REB,AST,TO,STL,BLK,PF',
};

/** Splits a total between players, so the box score adds up to the scoreboard. */
function split(r: Random, total: number, players: number): number[] {
  const shares = Array.from({ length: players }, () => 0);
  for (let i = 0; i < total; i++) shares[Math.floor(r() ** 1.6 * players)]!++;
  return shares;
}

function mockBoxGroups(game: MockGame, side: 'home' | 'away', p: Progress) {
  const { league } = game;
  const other = side === 'home' ? 'away' : 'home';
  const r = random(`box:${league}:${game.id}:${side}`);
  const score = sum(p, side);
  const allowed = sum(p, other);
  const players = rosterOf(league, game[side]).flatMap((g) => g.items);
  const at = (...positions: string[]) => players.filter((x) => positions.includes(x.position.abbreviation));
  const group = (name: string, athletes: typeof players, line: (index: number) => (string | number)[], key: 'name' | 'type' | null = 'name') => ({
    ...(key ? { [key]: name } : {}),
    labels: BOX_COLUMNS[name]!.split(','),
    totals: [] as string[],
    athletes: athletes.map((a, i) => ({
      athlete: { id: a.id, displayName: a.displayName, shortName: `${a.firstName[0]}. ${a.lastName}`, position: a.position },
      starter: i < 5, didNotPlay: false, stats: line(i).map(String),
    })),
  });
  const average = (yards: number, count: number) => (yards / Math.max(1, count)).toFixed(1);

  if (LEAGUES[league].host === 'basketball') {
    const active = players.slice(0, 10);
    const points = split(r, score, active.length);
    const lines = points.map((pts) => {
      const threes = int(r, 0, Math.floor(pts / 5));
      const twos = Math.floor((pts - threes * 3) / 2);
      const free = pts - threes * 3 - twos * 2;
      const shot = threes + int(r, 0, 3);
      return [int(r, 10, 36), pts, `${threes + twos}-${shot + twos + int(r, 0, 5)}`, `${threes}-${shot}`, `${free}-${free + int(r, 0, 1)}`, int(r, 0, 11), int(r, 0, 8), int(r, 0, 4), int(r, 0, 3), int(r, 0, 2), int(r, 0, 5)];
    });
    const add = (column: number) => {
      const cells = lines.map((l) => String(l[column]).split('-').map(Number));
      return cells[0]!.map((_, i) => cells.reduce((total, c) => total + c[i]!, 0)).join('-');
    };
    const table = group('basketball', active, (i) => lines[i]!, null);
    const bench = group('basketball', players.slice(10), () => [], null).athletes.map((a) => ({ ...a, starter: false, didNotPlay: true, reason: "COACH'S DECISION" }));
    return [{ ...table, totals: ['', ...Array.from({ length: 10 }, (_, i) => add(i + 1))], athletes: [...table.athletes, ...bench] }];
  }
  if (league === 'mlb') {
    const batters = at('C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF').slice(0, 9);
    const runs = split(r, score, batters.length);
    const batted = split(r, score, batters.length);
    return [
      group('batting', batters, (i) => {
        const hits = Math.min(4, runs[i]! + int(r, 0, 1));
        return [`${hits}-4`, 4, runs[i]!, hits, batted[i]!, batted[i]! > 1 ? 1 : 0, int(r, 0, 1), int(r, 0, 2), `.${int(r, 210, 320)}`];
      }, 'type'),
      group('pitching', at('P').slice(0, 3), (i) => {
        const earned = split(random(`runs:${game.id}:${side}`), allowed, 3)[i]!;
        return [`${[6, 2, 1][i]}.0`, earned + int(r, 0, 3), earned, earned, int(r, 0, 2), int(r, 0, 7), earned > 1 ? 1 : 0, (2 + r() * 3).toFixed(2)];
      }, 'type'),
    ];
  }
  if (league === 'nhl') {
    const skaters = [...at('C', 'LW', 'RW'), ...at('D')];
    const goals = split(r, score, skaters.length);
    const assists = split(r, Math.round(score * 1.6), skaters.length);
    const line = (i: number) => [int(r, 0, 3), int(r, 0, 5), int(r, -2, 2), `${int(r, 11, 24)}:${int(r, 10, 59)}`, goals[i]!, assists[i]!, goals[i]! + int(r, 0, 4), pick(r, [0, 0, 0, 2])];
    const forwards = at('C', 'LW', 'RW');
    const saves = int(r, 18, 34);
    return [
      group('forwards', forwards, line),
      group('defenses', at('D'), (i) => line(forwards.length + i)),
      group('goalies', at('G').slice(0, 1), () => [allowed, saves + allowed, saves, (saves / (saves + allowed)).toFixed(3).slice(1), '60:00', 0]),
    ];
  }
  const touchdowns = Math.floor(score / 7);
  const thrown = int(r, 0, touchdowns);
  const caught = [int(r, 40, 110), int(r, 20, 80), int(r, 5, 50)];
  const receptions = [int(r, 4, 9), int(r, 2, 6), int(r, 1, 5)];
  const yards = caught.reduce((a, b) => a + b);
  const completions = receptions.reduce((a, b) => a + b);
  const carries = int(r, 14, 26);
  const rushed = int(r, 45, 160);
  const caughtScores = split(r, thrown, 3);
  return [
    group('passing', at('QB'), () => [`${completions}/${completions + int(r, 5, 14)}`, yards, average(yards, completions + 9), thrown, int(r, 0, 2)]),
    group('rushing', at('RB'), () => [carries, rushed, average(rushed, carries), touchdowns - thrown, int(r, 9, 40)]),
    group('receiving', at('WR', 'TE'), (i) => [receptions[i]!, caught[i]!, average(caught[i]!, receptions[i]!), caughtScores[i]!, Math.min(caught[i]!, int(r, 12, 50))]),
    group('defensive', at('DE', 'DT', 'LB', 'CB', 'S'), () => [int(r, 2, 11), int(r, 1, 2), int(r, 0, 1), int(r, 0, 2), int(r, 0, 2)]),
    group('interceptions', [], () => []),
  ];
}

function mockTeamStats(game: MockGame, side: 'home' | 'away', p: Progress): Record<string, string | number> {
  const { league } = game;
  const r = random(`team-stats:${game.id}:${side}`);
  const score = sum(p, side);
  const ratio = (made: number, tried: number) => (tried ? made / tried : 0);
  if (LEAGUES[league].host === 'basketball') {
    const [threes, free] = [Math.floor(score / 9), Math.floor(score / 6)];
    const made = Math.max(threes, Math.round((score - free - threes) / 2));
    const [tried, threesTried, freeTried] = [Math.round(made * (1.9 + r() * 0.5)), Math.round(threes * (2.2 + r())), free + int(r, 0, 7)];
    const [offensive, defensive, turnovers] = [int(r, 5, 14), int(r, 20, 36), int(r, 7, 18)];
    const percent = (a: number, b: number) => Math.round(ratio(a, b) * 100);
    return {
      'fieldGoalsMade-fieldGoalsAttempted': `${made}-${tried}`, fieldGoalPct: percent(made, tried),
      'threePointFieldGoalsMade-threePointFieldGoalsAttempted': `${threes}-${threesTried}`, threePointFieldGoalPct: percent(threes, threesTried),
      'freeThrowsMade-freeThrowsAttempted': `${free}-${freeTried}`, freeThrowPct: percent(free, freeTried),
      totalRebounds: offensive + defensive, offensiveRebounds: offensive, defensiveRebounds: defensive,
      assists: int(r, 10, 30), steals: int(r, 3, 11), blocks: int(r, 1, 9), totalTurnovers: turnovers, turnoverPoints: int(r, 6, 24),
      pointsInPaint: int(r, 10, 27) * 2, fastBreakPoints: int(r, 4, 20), largestLead: int(r, 2, 19),
      fouls: int(r, 13, 25), totalTechnicalFouls: int(r, 0, 1), flagrantFouls: 0,
    };
  }
  if (league === 'nhl') {
    const chances = int(r, 1, 5);
    const goals = Math.min(score, int(r, 0, 2), chances);
    const penalties = int(r, 1, 6);
    // Both teams share the same faceoffs.
    const won = int(random(`faceoffs:${game.id}`), 22, 38);
    const faceoffs = side === 'home' ? won : 60 - won;
    return {
      shotsTotal: score + int(r, 18, 34), faceoffsWon: faceoffs, faceoffPercent: (faceoffs / 0.6).toFixed(1),
      powerPlayGoals: goals, powerPlayOpportunities: chances, powerPlayPct: (ratio(goals, chances) * 100).toFixed(1), shortHandedGoals: 0,
      hits: int(r, 14, 34), blockedShots: int(r, 8, 22), takeaways: int(r, 2, 11), giveaways: int(r, 4, 18),
      penalties, penaltyMinutes: penalties * 2,
    };
  }
  const [passing, rushing, passes, rushes] = [int(r, 140, 340), int(r, 50, 220), int(r, 22, 44), int(r, 18, 42)];
  const [byPass, byRush, byPenalty] = [int(r, 5, 16), int(r, 3, 11), int(r, 0, 3)];
  const [fumbles, interceptions, sacks, penalties] = [int(r, 0, 2), int(r, 0, 2), int(r, 0, 5), int(r, 2, 10)];
  const [thirds, fourths, redZone] = [int(r, 9, 16), int(r, 0, 3), int(r, 1, 5)];
  const held = int(random(`possession:${game.id}`), 1450, 2150);
  const seconds = side === 'home' ? held : 3600 - held;
  return {
    firstDowns: byPass + byRush + byPenalty, firstDownsPassing: byPass, firstDownsRushing: byRush, firstDownsPenalty: byPenalty,
    thirdDownEff: `${int(r, 2, 8)}-${thirds}`, fourthDownEff: `${int(r, 0, fourths)}-${fourths}`, redZoneAttempts: `${int(r, 0, redZone)}-${redZone}`,
    totalOffensivePlays: passes + rushes + sacks, totalYards: passing + rushing, yardsPerPlay: ((passing + rushing) / (passes + rushes + sacks)).toFixed(1),
    totalDrives: int(r, 9, 13), netPassingYards: passing, completionAttempts: `${Math.round(passes * (0.5 + r() * 0.25))}/${passes}`,
    yardsPerPass: (passing / passes).toFixed(1), sacksYardsLost: `${sacks}-${sacks * 7}`,
    rushingYards: rushing, rushingAttempts: rushes, yardsPerRushAttempt: (rushing / rushes).toFixed(1),
    turnovers: fumbles + interceptions, fumblesLost: fumbles, interceptions, totalPenaltiesYards: `${penalties}-${penalties * 8}`,
    possessionTime: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`,
  };
}

function espnSummary(league: LeagueId, eventId: number, now: number) {
  // Game ids contain the day they were generated for.
  const day = new Date(Math.floor((eventId % 10_000_000) / 100) * DAY).toISOString().slice(0, 10);
  const game = inSeason(day, now) ? gamesOn(league, day, now).find((g) => g.id === eventId) : undefined;
  if (!game) return null;
  const event = espnEvent(game, now);
  const p = progress(game, now);
  const sides = ['away', 'home'] as const;
  const statistics = (side: 'home' | 'away') => {
    if (league !== 'mlb') return Object.entries(mockTeamStats(game, side, p)).map(([name, value]) => ({ name, displayValue: String(value) }));
    const r = random(`team-stats:${game.id}:${side}`);
    const stat = (name: string, value: number) => ({ name, displayValue: String(value) });
    return [
      { name: 'batting', stats: [stat('runs', sum(p, side)), stat('hits', sum(p, side) + int(r, 2, 6)), stat('walks', int(r, 0, 6)), stat('strikeouts', int(r, 4, 13)), stat('runnersLeftOnBase', int(r, 3, 11))] },
      { name: 'pitching', stats: [stat('pitches', int(r, 115, 165)), stat('strikes', int(r, 72, 100))] },
      { name: 'fielding', stats: [stat('errors', int(r, 0, 2))] },
    ];
  };
  return {
    header: { competitions: event.competitions },
    boxscore: {
      teams: sides.map((side) => ({ team: espnTeam(game[side]), homeAway: side, statistics: statistics(side) })),
      ...(p.state === 'pre' ? {} : { players: sides.map((side) => ({ team: espnTeam(game[side]), statistics: mockBoxGroups(game, side, p) })) }),
    },
  };
}

function espn(url: URL, now: number): unknown {
  if (url.hostname.startsWith('sports.core')) {
    const league = LEAGUE_IDS.find((l) => url.pathname.includes(`/leagues/${LEAGUES[l].espnPath.split('/')[1]}/`));
    return league ? espnPollHistory(league, url.pathname, now) : null;
  }
  const league = LEAGUE_IDS.find((l) => url.pathname.includes(`/${LEAGUES[l].espnPath}/`));
  if (!league) return null;
  const rest = url.pathname.split(`/${LEAGUES[league].espnPath}/`)[1]!;
  const [resource, id, sub] = rest.split('/');
  if (resource === 'scoreboard') return espnScoreboard(league, url.searchParams.get('dates')!, now);
  if (resource === 'standings') return espnStandings(league, now);
  if (resource === 'rankings') return espnRankings(league, now);
  if (resource === 'summary') return espnSummary(league, Number(url.searchParams.get('event')), now);
  if (resource === 'teams') {
    const team = teamById(league, id!);
    if (!team) return null;
    if (sub === 'schedule') {
      if (url.searchParams.get('seasontype') !== '2') return { events: [] };
      const today = easternDay(now);
      const games = gamesBetween(league, addDays(today, -PAST_DAYS), addDays(today, FUTURE_DAYS), now);
      const results = games.filter((g) => progress(g, now).state === 'post');
      const events = games.filter((g) => g.home.id === id || g.away.id === id).map((g) => espnEvent(g, now, results));
      // Unlike scoreboards, the real schedule names this `record` and leaves it out of upcoming games.
      const asSchedule = (state: string) => ({ records, ...rest }: (typeof events)[number]['competitions'][number]['competitors'][number]) => {
        if (state === 'pre') return rest;
        const points = league === 'nhl' ? ', 0 PTS' : '';
        return { ...rest, record: records.map(({ summary, ...r }) => ({ ...r, displayValue: summary + points })) };
      };
      return {
        events: events.map((e) => ({
          ...e,
          competitions: e.competitions.map((c) => ({ ...c, competitors: c.competitors.map(asSchedule(c.status.type.state)) })),
        })),
      };
    }
    const groups = rosterOf(league, team);
    const r = random(`coach:${league}:${id}`);
    const rec = recordOf(team);
    return {
      athletes: LEAGUES[league].host === 'basketball' ? groups[0]!.items : groups,
      coach: [{ firstName: pick(r, FIRST), lastName: pick(r, LAST) }],
      team: { ...espnTeam(team), recordSummary: `${rec.wins}-${rec.losses}`, standingSummary: `${pick(r, ['1st', '2nd', '3rd', '4th'])} in ${team.division ?? team.conference}` },
    };
  }
  if (resource === 'athletes') {
    const team = teamById(league, String(Math.floor(Number(id) / 1000)));
    const player = team && rosterOf(league, team).flatMap((g) => g.items).find((p) => p.id === id);
    if (!team || !player) return null;
    const r = random(`stats:${league}:${id}`);
    return {
      athlete: {
        ...player,
        team: espnTeam(team),
        displayBirthPlace: pick(r, ['Dallas, TX', 'Atlanta, GA', 'Chicago, IL', 'Toronto, ON', 'Phoenix, AZ', 'Miami, FL']),
        displayDOB: `${int(r, 1, 28)}/${int(r, 1, 12)}/${new Date(now).getUTCFullYear() - player.age - 1}`,
        displayExperience: LEAGUES[league].college ? pick(r, ['Freshman', 'Sophomore', 'Junior', 'Senior']) : `${int(r, 1, 14)} seasons`,
        status: { name: 'Active' },
        statsSummary: {
          displayName: 'Season stats',
          statistics: STATS[league].map((label) => ({ shortDisplayName: label, displayValue: String(int(r, 2, 40)), rankDisplayValue: `${int(r, 11, 20)}th` })),
        },
      },
    };
  }
  return null;
}

export function createMockHttp(now: () => number): Http {
  return async (raw) => {
    const url = new URL(raw);
    const body = url.hostname.endsWith('api-sports.io') ? apiSports(url, now()) : espn(url, now());
    // Round-trip through JSON so mock values have the same types as real responses.
    return { status: body ? 200 : 404, headers: new Headers(), body: body ? JSON.parse(JSON.stringify(body)) : null };
  };
}
