import type { Game, LeagueId } from '../../shared/types.ts';

/** YYYY-MM-DD for an instant in a time zone. */
export const dayKey = (time: string | number, zone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(time));

// Calendar dates carry no zone, so they are built and formatted in UTC.
const utc = (day: string) => new Date(`${day}T00:00:00Z`);

export const addDays = (day: string, n: number) => new Date(utc(day).getTime() + n * 86_400_000).toISOString().slice(0, 10);

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1 + n, 1)).toISOString().slice(0, 7);
}

export const formatDay = (day: string, options: Intl.DateTimeFormatOptions) =>
  utc(day).toLocaleDateString('en-US', { timeZone: 'UTC', ...options });

export function dayLabel(day: string, today: string): string {
  if (day === today) return 'Today';
  if (day === addDays(today, -1)) return 'Yesterday';
  if (day === addDays(today, 1)) return 'Tomorrow';
  return formatDay(day, { weekday: 'long', month: 'short', day: 'numeric' });
}

export const gameTime = (game: Game, zone: string, hour12: boolean) =>
  game.timeTbd
    ? 'Time TBD'
    : new Date(game.start).toLocaleTimeString('en-US', {
        timeZone: zone, hour: 'numeric', minute: '2-digit', hourCycle: hour12 ? 'h12' : 'h23',
      });

const REGULATION: Record<LeagueId, number> = { nfl: 4, mlb: 9, nba: 4, nhl: 3, ncaab: 2, ncaaf: 4 };

export function periodLabel(league: LeagueId, index: number): string {
  const regulation = REGULATION[league];
  if (league === 'mlb' || index < regulation) return String(index + 1);
  const extra = index - regulation + 1;
  if (league === 'nhl' && extra === 2) return 'SO';
  return extra === 1 ? 'OT' : `${extra}OT`;
}

const CONFERENCES: Record<string, string> = {
  'American Football Conference': 'AFC',
  'National Football Conference': 'NFC',
  'American League': 'AL',
  'National League': 'NL',
  'Atlantic Coast Conference': 'ACC',
  'Southeastern Conference': 'SEC',
  'Mid-American Conference': 'MAC',
  'Conference USA': 'C-USA',
  'FBS Independents': 'Independents',
  'Coastal Athletic Association': 'CAA',
  'Mid-Eastern Athletic Conference': 'MEAC',
  'Southwestern Athletic Conference': 'SWAC',
  'Metro Atlantic Athletic Conference': 'MAAC',
  'Western Athletic Conference': 'WAC',
};

export const conferenceName = (name: string) => CONFERENCES[name] ?? name.replace(/ (Conference|League)$/, '');

export const divisionName = (name: string) =>
  name.replace(/^American League/, 'AL').replace(/^National League/, 'NL').replace(/ Division$/, '');

export function ordinal(n: number): string {
  const suffix = { one: 'st', two: 'nd', few: 'rd', other: 'th' }[
    new Intl.PluralRules('en-US', { type: 'ordinal' }).select(n) as 'one' | 'two' | 'few' | 'other'
  ];
  return `${n}${suffix}`;
}
