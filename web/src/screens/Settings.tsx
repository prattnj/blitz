import { faArrowRightFromBracket, faChevronDown, faChevronUp, faEye, faEyeSlash, faMagnifyingGlass, faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { LeagueId, Settings as SettingsType } from '../../../shared/types.ts';
import { teamKey, useFavorites, useLogout, useMeta, useSaveSettings, useSession, useSettings, useStatus } from '../api.ts';
import { FavoriteButton, LEAGUE_ICONS, Page, ScreenHeader, Tabs, TeamLogo } from '../ui.tsx';

const US_ZONES: [string, string][] = [
  ['America/New_York', 'Eastern'],
  ['America/Chicago', 'Central'],
  ['America/Denver', 'Mountain'],
  ['America/Phoenix', 'Arizona'],
  ['America/Los_Angeles', 'Pacific'],
  ['America/Anchorage', 'Alaska'],
  ['Pacific/Honolulu', 'Hawaii'],
];
const OTHER_ZONES = Intl.supportedValuesOf('timeZone').filter((z) => !US_ZONES.some(([id]) => id === z));

export function Settings() {
  const settings = useSettings();
  const { leagues } = useMeta();
  const save = useSaveSettings();
  const set = (patch: Partial<SettingsType>) => save.mutate(patch);
  const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  return (
    <>
      <ScreenHeader title="Settings" />
      <Page narrow>
        {save.isError && <p role="alert" className="mb-4 rounded-xl bg-live/15 px-4 py-3 text-sm">That change was not saved. {save.error.message}</p>}
        <div className="space-y-8">
          <Favorites />

          <Group title="League tabs" hint="Use the arrows to reorder the tabs on Scores and Standings, and the eye to hide a league. Favorite teams in hidden leagues still show up.">
            <LeagueList settings={settings} set={set} />
          </Group>

          <Group title="Display">
            <SelectRow label="Open Scores on" value={settings.defaultLeague} onChange={(v) => set({ defaultLeague: v as LeagueId | 'favorites' })}>
              <option value="favorites">Favorites</option>
              {leagues.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </SelectRow>
            <SelectRow label="Time zone" value={settings.timezone} onChange={(v) => set({ timezone: v })}>
              <option value="auto">Match device ({deviceZone.split('/').at(-1)!.replaceAll('_', ' ')})</option>
              <optgroup label="United States">
                {US_ZONES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </optgroup>
              <optgroup label="Everywhere else">
                {OTHER_ZONES.map((z) => <option key={z} value={z}>{z.replaceAll('_', ' ')}</option>)}
              </optgroup>
            </SelectRow>
            <SelectRow label="Team names" value={settings.teamNames} onChange={(v) => set({ teamNames: v as 'full' | 'abbr' })}>
              <option value="full">Full</option>
              <option value="abbr">Abbreviated</option>
            </SelectRow>
            <ToggleRow label="24-hour time" checked={!settings.hour12} onChange={(on) => set({ hour12: !on })} />
            <ToggleRow label="Team logos" checked={settings.showLogos} onChange={(on) => set({ showLogos: on })} />
            <ToggleRow label="Reduce motion" checked={settings.reduceMotion} onChange={(on) => set({ reduceMotion: on })} />
          </Group>

          <DataUsage />
          <SignOut />
        </div>
      </Page>
    </>
  );
}

function Group({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="text-lg font-bold">{title}</h2>
      {hint && <p className="mt-0.5 text-sm text-muted">{hint}</p>}
      <div className="card mt-3 divide-y divide-line overflow-hidden empty:hidden">{children}</div>
    </section>
  );
}

const rowClass = 'flex min-h-13 items-center justify-between gap-4 px-4';

function SelectRow({ label, value, onChange, children }: { label: string; value: string; onChange: (v: string) => void; children: ReactNode }) {
  const id = useId();
  return (
    <div className={rowClass}>
      <label htmlFor={id} className="shrink-0 font-medium">{label}</label>
      <span className="relative min-w-0">
        <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className="h-11 w-full appearance-none truncate rounded-lg bg-surface pr-6 pl-2 text-right text-muted hover:text-ink">
          {children}
        </select>
        <FontAwesomeIcon icon={faChevronDown} className="pointer-events-none absolute top-1/2 right-1 -translate-y-1/2 text-[10px] text-muted" />
      </span>
    </div>
  );
}

function ToggleRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className={`${rowClass} w-full text-left font-medium -outline-offset-2`}>
      {label}
      <span className={`h-7 w-12 shrink-0 rounded-full p-0.5 transition-colors duration-200 ${checked ? 'bg-volt' : 'bg-line'}`}>
        <span className={`block size-6 rounded-full bg-white transition-transform duration-200 ease-snap ${checked ? 'translate-x-5' : ''}`} />
      </span>
    </button>
  );
}

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function Favorites() {
  const { leagues, teams } = useMeta();
  const { leagueOrder } = useSettings();
  const { favorites, toggle } = useFavorites();
  const [league, setLeague] = useState<LeagueId>(leagueOrder[0]!);
  const [search, setSearch] = useState('');

  const chosen = favorites.map((key) => teams.find((t) => teamKey(t) === key)).filter((t) => t !== undefined);
  const nameOf = (id: LeagueId) => leagues.find((l) => l.id === id)!.name;
  const words = fold(search).split(/\s+/).filter(Boolean);
  // Searching covers every league; otherwise browse one at a time.
  const results = words.length
    ? teams.filter((t) => words.every((w) => fold(`${t.name} ${t.abbr} ${nameOf(t.league)}`).includes(w)))
    : teams.filter((t) => t.league === league);

  return (
    <section>
      <h2 className="text-lg font-bold">Favorite teams</h2>
      {chosen.length > 0 ? (
        <ul className="mt-3 flex flex-wrap gap-2">
          {chosen.map((team) => (
            <li key={teamKey(team)}>
              <button type="button" onClick={() => toggle(team)} aria-label={`Remove ${team.name} (${nameOf(team.league)})`} className="press flex h-10 items-center gap-2 rounded-full bg-raised pr-3.5 pl-2 text-sm font-semibold hover:bg-line">
                <TeamLogo src={team.logo} abbr={team.abbr} className="size-6" />
                {team.shortName}
                <FontAwesomeIcon icon={faXmark} className="text-xs text-muted" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-0.5 text-sm text-muted">Star the teams you follow. Their games fill the Favorites tab and your schedule.</p>
      )}

      <div className="card mt-3 overflow-hidden">
        <label className="flex items-center gap-3 border-b border-line px-4 focus-within:bg-raised/50">
          <FontAwesomeIcon icon={faMagnifyingGlass} className="text-sm text-muted" />
          <span className="sr-only">Search teams</span>
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search every league" className="h-12 min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted" />
        </label>
        {!words.length && (
          <div className="border-b border-line">
            <Tabs label="League" items={leagueOrder.map((id) => ({ id, label: nameOf(id) }))} value={league} onChange={setLeague} />
          </div>
        )}
        <ul key={words.length ? 'search' : league} className="h-80 overflow-y-auto">
          {results.map((team) => (
            <li key={teamKey(team)} className="flex items-center border-b border-line pr-1.5 pl-4 last:border-0">
              <Link to={`/team/${team.league}/${team.id}`} className="flex h-13 min-w-0 flex-1 items-center gap-3 font-medium hover:text-volt-soft">
                <TeamLogo src={team.logo} abbr={team.abbr} />
                <span className="truncate">{team.name}</span>
                {words.length > 0 && <span className="shrink-0 text-xs text-muted">{nameOf(team.league)}</span>}
              </Link>
              <FavoriteButton team={team} />
            </li>
          ))}
          {!results.length && <li className="px-4 py-10 text-center text-sm text-muted">No teams match that search.</li>}
        </ul>
      </div>
    </section>
  );
}

function LeagueList({ settings, set }: { settings: SettingsType; set: (patch: Partial<SettingsType>) => void }) {
  const { leagues } = useMeta();
  const { leagueOrder: order, hiddenLeagues: hidden } = settings;
  const swap = (i: number, j: number) => {
    const next = [...order];
    [next[i], next[j]] = [next[j]!, next[i]!];
    set({ leagueOrder: next });
  };
  const button = 'press grid size-11 place-items-center rounded-full text-sm text-muted hover:text-ink disabled:opacity-25';
  return (
    <>
      {order.map((id, i) => {
        const name = leagues.find((l) => l.id === id)!.name;
        const off = hidden.includes(id);
        return (
          <div key={id} className="flex h-13 items-center pr-1.5 pl-4">
            <span className={`flex flex-1 items-center gap-3 font-medium ${off ? 'text-muted line-through' : ''}`}>
              <FontAwesomeIcon icon={LEAGUE_ICONS[id]} className={off ? '' : 'text-volt-soft'} />
              {name}
            </span>
            <button type="button" aria-label={`Move ${name} up`} disabled={i === 0} onClick={() => swap(i, i - 1)} className={button}><FontAwesomeIcon icon={faChevronUp} /></button>
            <button type="button" aria-label={`Move ${name} down`} disabled={i === order.length - 1} onClick={() => swap(i, i + 1)} className={button}><FontAwesomeIcon icon={faChevronDown} /></button>
            <button type="button" aria-label={`Show ${name}`} aria-pressed={!off} onClick={() => set({ hiddenLeagues: off ? hidden.filter((l) => l !== id) : [...hidden, id] })} className={button}>
              <FontAwesomeIcon icon={off ? faEyeSlash : faEye} />
            </button>
          </div>
        );
      })}
    </>
  );
}

const HOSTS: Record<string, string> = { 'american-football': 'Football', basketball: 'Basketball', baseball: 'Baseball', hockey: 'Hockey' };

function DataUsage() {
  const { data } = useStatus();
  if (!data) return null;
  const hint =
    data.mode === 'mock'
      ? 'The server is running on mock data. Set BLITZ_ENV=prod for real scores.'
      : data.apiSportsKey
        ? 'API-Sports requests used today. Live scores only use these when ESPN is down.'
        : 'No API-Sports key is set, so everything comes from ESPN.';
  return (
    <Group title="Data" hint={hint}>
      {(data.mode === 'mock' || data.apiSportsKey) &&
        data.quotas.map(({ host, used, limit }) => (
          <div key={host} className="px-4 py-3">
            <div className="flex justify-between text-sm">
              <span className="font-medium">{HOSTS[host] ?? host}</span>
              <span className="text-muted tabular-nums">{used} of {limit}</span>
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line">
              <div className="h-full rounded-full bg-volt" style={{ width: `${Math.min(100, (used / limit) * 100)}%` }} />
            </div>
          </div>
        ))}
      {data.blocked.length > 0 && (
        <p className="px-4 py-3 text-sm text-muted">Not included in your API-Sports plan, so ESPN covers it: {data.blocked.join(', ')}</p>
      )}
    </Group>
  );
}

function SignOut() {
  const { data } = useSession();
  const logout = useLogout();
  if (!data?.passcodeRequired) return null;
  return (
    <button type="button" onClick={() => logout.mutate()} disabled={logout.isPending} className="press card flex h-13 w-full items-center justify-center gap-2.5 font-semibold text-live">
      <FontAwesomeIcon icon={faArrowRightFromBracket} /> Sign out
    </button>
  );
}
