// Rebuilds server/src/catalog.json (teams, conferences, divisions, colors) from ESPN.
// Run `npm run catalog` once a year or after conference realignment.
import { writeFileSync } from 'node:fs';
import type { LeagueId, Team } from '../../shared/types.ts';
import { LEAGUES, LEAGUE_IDS } from '../src/leagues.ts';

const BASE = 'https://site.api.espn.com/apis';

async function get(url: string): Promise<any> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

const pickLogo = (logos: any[] | undefined, rel: string) =>
  logos?.find((l) => l.rel?.includes(rel) && !l.rel.includes('scoreboard'))?.href;

async function build(league: LeagueId): Promise<Team[]> {
  const { espnPath, college } = LEAGUES[league];
  const [standings, list] = await Promise.all([
    get(`${BASE}/v2/sports/${espnPath}/standings?level=3`),
    get(`${BASE}/site/v2/sports/${espnPath}/teams?limit=1000`),
  ]);
  const details = new Map<string, any>(
    list.sports[0].leagues[0].teams.map((t: any) => [t.team.id, t.team]),
  );
  const teams = new Map<string, Team>();

  const visit = (node: any, path: string[]) => {
    for (const entry of node.standings?.entries ?? []) {
      const t = entry.team;
      const d = details.get(t.id) ?? {};
      const logos = d.logos ?? t.logos;
      teams.set(t.id, {
        id: t.id,
        league,
        name: t.displayName,
        shortName: college ? (t.shortDisplayName ?? t.location) : t.name,
        location: t.location,
        abbr: t.abbreviation ?? d.abbreviation ?? t.location.slice(0, 4).toUpperCase(),
        logo: pickLogo(logos, 'dark') ?? pickLogo(logos, 'default') ?? '',
        color: `#${d.color ?? '1d4ed8'}`,
        conference: path[0] ?? '',
        division: path[1] ?? null,
      });
    }
    for (const child of node.children ?? []) visit(child, [...path, child.name]);
  };
  for (const child of standings.children) visit(child, [child.name]);
  return [...teams.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const catalog: Record<string, Team[]> = {};
for (const league of LEAGUE_IDS) {
  catalog[league] = await build(league);
  console.log(league, catalog[league].length);
}
writeFileSync(new URL('../src/catalog.json', import.meta.url), JSON.stringify(catalog, null, 1) + '\n');
