import { faStar } from '@fortawesome/free-solid-svg-icons';
import { useEffect } from 'react';
import { useSearchParams } from 'react-router';
import type { LeagueId } from '../../shared/types.ts';
import { useMeta, useSettings } from './api.ts';
import { conferenceName } from './format.ts';
import { LEAGUE_ICONS, Tabs, type TabItem } from './ui.tsx';

export type LeagueTab = LeagueId | 'favorites';

/** Last selection on each screen, so leaving a screen and coming back keeps your place. */
const remembered = new Map<string, string>();

export function useLeagueSelection(screen: 'scores' | 'standings') {
  const { leagues } = useMeta();
  const settings = useSettings();
  const [params, setParams] = useSearchParams(remembered.get(screen) ?? '');

  const visible = settings.leagueOrder.filter((l) => !settings.hiddenLeagues.includes(l));
  const options: LeagueTab[] = screen === 'scores' ? ['favorites', ...visible] : visible;
  const wanted = params.get('league') ?? settings.defaultLeague;
  const league = options.find((l) => l === wanted) ?? options[0];

  const info = leagues.find((l) => l.id === league);
  const conference = info?.college
    ? (['top25', ...info.conferences].find((c) => c === params.get('conf')) ?? 'all')
    : null;

  const query = params.toString();
  useEffect(() => {
    if (query) remembered.set(screen, query);
  }, [screen, query]);

  const select = (next: LeagueTab, conf?: string) => {
    setParams(conf && conf !== 'all' ? { league: next, conf } : { league: next }, { replace: true });
    window.scrollTo({ top: 0 });
  };

  const items: TabItem<LeagueTab>[] = options.map((id) =>
    id === 'favorites'
      ? { id, label: 'Favorites', icon: faStar }
      : { id, label: leagues.find((l) => l.id === id)!.name, icon: LEAGUE_ICONS[id] },
  );
  const conferences: TabItem<string>[] | null = info?.college
    ? [
        { id: 'all', label: 'All' },
        { id: 'top25', label: 'Top 25' },
        ...info.conferences
          .map((id) => ({ id, label: conferenceName(id) }))
          .sort((a, b) => a.label.localeCompare(b.label)),
      ]
    : null;

  const tabs = league && (
    <>
      <Tabs label="League" items={items} value={league} onChange={(l) => select(l)} />
      {conferences && (
        <Tabs key={league} variant="pill" label="Conference" items={conferences} value={conference!} onChange={(c) => select(league, c)} />
      )}
    </>
  );
  return { league, conference, tabs };
}
