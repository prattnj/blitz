import type { LeagueId, StatGroup, StatRow } from '../../shared/types.ts';
import { LEAGUES } from './leagues.ts';

/** How to compare a stat: by size, as made and attempted, or as time. A `sub` stat details the one above it, without a bar. */
type Kind = 'count' | 'ratio' | 'clock' | 'sub';
type Layout = [title: string, stats: [name: string, label: string, kind?: Kind][]][];

const FOOTBALL: Layout = [
  ['Offense', [
    ['totalYards', 'Total yards'],
    ['totalOffensivePlays', 'Plays', 'sub'],
    ['yardsPerPlay', 'Yards per play', 'sub'],
    ['totalDrives', 'Drives', 'sub'],
    ['firstDowns', '1st downs'],
    ['firstDownsPassing', 'Passing', 'sub'],
    ['firstDownsRushing', 'Rushing', 'sub'],
    ['firstDownsPenalty', 'From penalties', 'sub'],
    ['possessionTime', 'Time of possession', 'clock'],
  ]],
  ['Efficiency', [
    ['thirdDownEff', '3rd down', 'ratio'],
    ['fourthDownEff', '4th down', 'ratio'],
    ['redZoneAttempts', 'Red zone', 'ratio'],
  ]],
  ['Passing', [
    ['netPassingYards', 'Passing yards'],
    ['completionAttempts', 'Completions/attempts', 'sub'],
    ['yardsPerPass', 'Yards per pass', 'sub'],
    ['sacksYardsLost', 'Sacks-yards lost', 'sub'],
  ]],
  ['Rushing', [
    ['rushingYards', 'Rushing yards'],
    ['rushingAttempts', 'Attempts', 'sub'],
    ['yardsPerRushAttempt', 'Yards per rush', 'sub'],
  ]],
  ['Mistakes', [
    ['turnovers', 'Turnovers'],
    ['fumblesLost', 'Fumbles lost', 'sub'],
    ['interceptions', 'Interceptions thrown', 'sub'],
    ['totalPenaltiesYards', 'Penalties-yards'],
  ]],
];

// ESPN labels this stat differently in the NBA and in college.
const basketball = (turnoverPoints: string): Layout => [
  ['Shooting', [
    ['fieldGoalsMade-fieldGoalsAttempted', 'Field goals', 'ratio'],
    ['fieldGoalPct', 'Field goal %', 'sub'],
    ['threePointFieldGoalsMade-threePointFieldGoalsAttempted', 'Three-pointers', 'ratio'],
    ['threePointFieldGoalPct', 'Three-point %', 'sub'],
    ['freeThrowsMade-freeThrowsAttempted', 'Free throws', 'ratio'],
    ['freeThrowPct', 'Free throw %', 'sub'],
  ]],
  ['Rebounds', [
    ['totalRebounds', 'Rebounds'],
    ['offensiveRebounds', 'Offensive', 'sub'],
    ['defensiveRebounds', 'Defensive', 'sub'],
  ]],
  ['Playmaking and defense', [
    ['assists', 'Assists'],
    ['steals', 'Steals'],
    ['blocks', 'Blocks'],
    ['totalTurnovers', 'Turnovers'],
    ['turnoverPoints', turnoverPoints, 'sub'],
  ]],
  ['Scoring', [
    ['pointsInPaint', 'Points in the paint'],
    ['fastBreakPoints', 'Fast break points'],
    ['largestLead', 'Largest lead'],
    ['leadPercentage', 'Time in the lead', 'sub'],
  ]],
  ['Fouls', [
    ['fouls', 'Fouls'],
    ['totalTechnicalFouls', 'Technical', 'sub'],
    ['flagrantFouls', 'Flagrant', 'sub'],
  ]],
];

const HOCKEY: Layout = [
  ['Offense', [
    ['shotsTotal', 'Shots'],
    ['faceoffsWon', 'Faceoffs won'],
    ['faceoffPercent', 'Faceoff win %', 'sub'],
  ]],
  ['Special teams', [
    ['powerPlayGoals', 'Power play goals'],
    ['powerPlayOpportunities', 'Opportunities', 'sub'],
    ['powerPlayPct', 'Power play %', 'sub'],
    ['shortHandedGoals', 'Short-handed goals'],
  ]],
  ['Defense', [
    ['hits', 'Hits'],
    ['blockedShots', 'Blocked shots'],
    ['takeaways', 'Takeaways'],
    ['giveaways', 'Giveaways'],
  ]],
  ['Penalties', [
    ['penaltyMinutes', 'Penalty minutes'],
    ['penalties', 'Penalties', 'sub'],
  ]],
];

const BASEBALL: Layout = [
  ['Batting', [
    ['batting.runs', 'Runs'],
    ['batting.hits', 'Hits'],
    ['batting.avg', 'Batting average', 'sub'],
    ['batting.doubles', 'Doubles', 'sub'],
    ['batting.triples', 'Triples', 'sub'],
    ['batting.homeRuns', 'Home runs'],
    ['batting.totalBases', 'Total bases'],
    ['batting.walks', 'Walks'],
    ['batting.strikeouts', 'Strikeouts'],
    ['batting.runnersLeftOnBase', 'Left on base'],
    ['batting.stolenBases', 'Stolen bases'],
  ]],
  ['Pitching', [
    ['pitching.pitches', 'Pitches'],
    ['pitching.strikes', 'Strikes', 'sub'],
    ['pitching.earnedRuns', 'Earned runs allowed'],
  ]],
  ['Fielding', [
    ['fielding.errors', 'Errors'],
    ['fielding.doublePlays', 'Double plays'],
  ]],
];

const layoutFor = (league: LeagueId): Layout => {
  const { host } = LEAGUES[league];
  if (host === 'american-football') return FOOTBALL;
  if (host === 'hockey') return HOCKEY;
  if (host === 'baseball') return BASEBALL;
  return basketball(league === 'nba' ? 'Points conceded off turnovers' : 'Points off turnovers');
};

/** Baseball nests its stats in groups; the other sports send one list. */
function valuesByName(team: any): Map<string, string> {
  const stats: any[] = team?.statistics ?? [];
  return new Map(
    stats
      .flatMap((s) => (s.stats ? s.stats.map((x: any) => [`${s.name}.${x.name}`, x.displayValue]) : [[s.name, s.displayValue]]))
      .filter(([, value]) => value !== undefined && value !== null && value !== '')
      .map(([name, value]) => [name, /pct|percent/i.test(name) ? `${value}%` : String(value)]),
  );
}

function amount(value: string, kind: Kind): number {
  if (kind === 'clock') {
    const [minutes, seconds] = value.split(':').map(Number);
    return minutes! * 60 + (seconds ?? 0);
  }
  if (kind === 'ratio') {
    const [made, tried] = value.split(/[-/]/).map(Number);
    return tried ? made! / tried : 0;
  }
  // "5-29" is five penalties for 29 yards. Yardage can also be negative.
  return Math.max(0, parseFloat(value) || 0);
}

function awayShare(away: string, home: string, kind: Kind): number | null {
  if (kind === 'sub') return null;
  const [a, h] = [amount(away, kind), amount(home, kind)];
  return a + h > 0 ? a / (a + h) : null;
}

export function parseTeamStats(league: LeagueId, awayTeam: any, homeTeam: any): StatGroup[] {
  const [away, home] = [valuesByName(awayTeam), valuesByName(homeTeam)];
  return layoutFor(league)
    .map(([title, stats]) => ({
      title,
      rows: stats.flatMap(([name, label, kind = 'count']): StatRow[] => {
        const [a, h] = [away.get(name), home.get(name)];
        return a === undefined || h === undefined
          ? []
          : [{ label, away: a, home: h, sub: kind === 'sub', awayShare: awayShare(a, h, kind) }];
      }),
    }))
    .filter((group) => group.rows.length);
}
