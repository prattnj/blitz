import type { LeagueId, Settings } from '../../shared/types.ts';
import { kvGet, kvSet, type Db } from './db.ts';
import { isLeague, LEAGUE_IDS } from './leagues.ts';
import { parseTeamKey } from './sports.ts';
import { isTimeZone } from './time.ts';

const DEFAULTS: Settings = {
  favorites: [],
  timezone: 'auto',
  hour12: true,
  defaultLeague: 'favorites',
  leagueOrder: LEAGUE_IDS,
  hiddenLeagues: [],
  teamNames: 'full',
  showLogos: true,
  reduceMotion: false,
};

export const getSettings = (db: Db): Settings => ({ ...DEFAULTS, ...kvGet<Partial<Settings>>(db, 'settings') });

/** Applies the valid fields of a patch and ignores the rest. */
export function updateSettings(db: Db, patch: Record<string, unknown>): Settings {
  const next = getSettings(db);
  const leagues = (v: unknown): LeagueId[] | null => (Array.isArray(v) ? [...new Set(v.filter(isLeague))] : null);

  if (Array.isArray(patch.favorites)) {
    next.favorites = [...new Set(patch.favorites.filter((k): k is string => typeof k === 'string' && parseTeamKey(k) !== null))];
  }
  if (patch.timezone === 'auto' || isTimeZone(patch.timezone)) next.timezone = patch.timezone;
  if (patch.defaultLeague === 'favorites' || isLeague(patch.defaultLeague)) next.defaultLeague = patch.defaultLeague;
  if (patch.teamNames === 'full' || patch.teamNames === 'abbr') next.teamNames = patch.teamNames;
  for (const key of ['hour12', 'showLogos', 'reduceMotion'] as const) {
    if (typeof patch[key] === 'boolean') next[key] = patch[key];
  }
  const order = leagues(patch.leagueOrder);
  if (order) next.leagueOrder = [...order, ...LEAGUE_IDS.filter((l) => !order.includes(l))];
  const hidden = leagues(patch.hiddenLeagues);
  if (hidden) next.hiddenLeagues = hidden;

  kvSet(db, 'settings', next);
  return next;
}
