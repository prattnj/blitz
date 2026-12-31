import { keepPreviousData, QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  BoxScore, Game, LeagueId, MetaResponse, Player, ScheduleResponse, ScoresResponse, SessionResponse, Settings, StandingsResponse,
  StatusResponse, Team, TeamPage, TeamSchedule,
} from '../../shared/types.ts';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init?: { method: string; body?: unknown }): Promise<T> {
  const hasBody = init?.body !== undefined;
  const res = await fetch(`/api/${path}`, {
    method: init?.method,
    headers: hasBody ? { 'content-type': 'application/json' } : undefined,
    body: hasBody ? JSON.stringify(init.body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    // An expired session anywhere sends the user back to the passcode screen.
    if (res.status === 401 && path !== 'login') {
      queryClient.setQueryData<SessionResponse>(['session'], { authenticated: false, passcodeRequired: true });
    }
    throw new ApiError(res.status, data?.error ?? 'Something went wrong.');
  }
  return data as T;
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: (count, error) => count < 2 && !(error instanceof ApiError && error.status < 500),
    },
  },
});

export const useSession = () =>
  useQuery({ queryKey: ['session'], queryFn: () => request<SessionResponse>('session'), staleTime: Infinity });

export function useLogin() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (passcode: string) => request('login', { method: 'POST', body: { passcode } }),
    onSuccess: () => client.invalidateQueries(),
  });
}

export function useLogout() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => request('logout', { method: 'POST' }),
    onSuccess: () => {
      client.setQueryData<SessionResponse>(['session'], { authenticated: false, passcodeRequired: true });
      client.removeQueries({ predicate: (q) => q.queryKey[0] !== 'session' });
    },
  });
}

export const useMetaQuery = () =>
  useQuery({ queryKey: ['meta'], queryFn: () => request<MetaResponse>('meta'), staleTime: Infinity });

export const useSettingsQuery = () =>
  useQuery({ queryKey: ['settings'], queryFn: () => request<Settings>('settings') });

/** Only for components below App, which waits for both to load. */
export const useMeta = () => useMetaQuery().data!;
export const useSettings = () => useSettingsQuery().data!;

export function useSaveSettings() {
  const client = useQueryClient();
  return useMutation({
    // One at a time, so quick changes reach the server in order.
    scope: { id: 'settings' },
    mutationFn: (patch: Partial<Settings>) => request<Settings>('settings', { method: 'PUT', body: patch }),
    onMutate: async (patch) => {
      await client.cancelQueries({ queryKey: ['settings'] });
      client.setQueryData<Settings>(['settings'], (old) => old && { ...old, ...patch });
    },
    onSettled: (_data, _error, patch) => {
      if (client.isMutating() > 1) return;
      void client.invalidateQueries({ queryKey: ['settings'] });
      if (patch.favorites) {
        void client.invalidateQueries({ queryKey: ['scores', 'favorites'] });
        void client.invalidateQueries({ queryKey: ['schedule'] });
      }
    },
  });
}

export const teamKey = (t: { league: LeagueId; id: string }) => `${t.league}:${t.id}`;

export function useFavorites() {
  const { favorites } = useSettings();
  const save = useSaveSettings();
  return {
    favorites,
    isFavorite: (team: Team) => favorites.includes(teamKey(team)),
    toggle: (team: Team) => {
      const key = teamKey(team);
      save.mutate({ favorites: favorites.includes(key) ? favorites.filter((k) => k !== key) : [...favorites, key] });
    },
  };
}

export const useZone = () => {
  const { timezone } = useSettings();
  return timezone === 'auto' ? Intl.DateTimeFormat().resolvedOptions().timeZone : timezone;
};

const SOON = 10 * 60_000;

function scoresInterval(data: ScoresResponse | undefined): number {
  if (data?.today.some((g) => g.state === 'live')) return 30_000;
  if (data?.today.some((g) => g.state === 'pre' && Date.parse(g.start) < Date.now() + SOON)) return 60_000;
  return 5 * 60_000;
}

export function useScores(league: LeagueId | 'favorites', conference: string | null) {
  const tz = useZone();
  const params = new URLSearchParams({ league, tz });
  if (conference) params.set('conference', conference);
  return useQuery({
    queryKey: ['scores', league, conference, tz],
    queryFn: () => request<ScoresResponse>(`scores?${params}`),
    refetchInterval: (query) => scoresInterval(query.state.data),
  });
}

export function useBoxScore(game: Game) {
  const params = new URLSearchParams({ start: game.start });
  if (game.home.teamId) params.set('home', game.home.teamId);
  if (game.away.teamId) params.set('away', game.away.teamId);
  return useQuery({
    // The state is part of the key so the final statistics load as soon as the game ends.
    queryKey: ['boxscore', game.id, game.state],
    queryFn: () => request<BoxScore>(`games/${game.league}/${game.id}/boxscore?${params}`),
    refetchInterval: game.state === 'live' ? 30_000 : false,
    placeholderData: keepPreviousData,
  });
}

export const useStandings = (league: LeagueId, top25: boolean) =>
  useQuery({
    queryKey: ['standings', league, top25],
    queryFn: () => request<StandingsResponse>(`standings?league=${league}${top25 ? '&view=top25' : ''}`),
    staleTime: 5 * 60_000,
  });

export const useSchedule = (month: string) =>
  useQuery({
    queryKey: ['schedule', month],
    queryFn: () => request<ScheduleResponse>(`schedule?month=${month}`),
    staleTime: 60_000,
  });

export const useTeamPage = (league: string, id: string) =>
  useQuery({
    queryKey: ['team', league, id],
    queryFn: () => request<TeamPage>(`teams/${league}/${id}`),
    refetchInterval: (query) => (query.state.data?.upcoming.some((g) => g.state === 'live') ? 30_000 : false),
  });

export const useTeamSchedule = (league: LeagueId, id: string) =>
  useQuery({
    queryKey: ['team-schedule', league, id],
    queryFn: () => request<TeamSchedule>(`teams/${league}/${id}/schedule`),
    refetchInterval: (query) => (query.state.data?.games.some((g) => g.state === 'live') ? 30_000 : false),
  });

export const usePlayer = (league: string, id: string) =>
  useQuery({
    queryKey: ['player', league, id],
    queryFn: () => request<Player>(`players/${league}/${id}`),
    staleTime: 5 * 60_000,
  });

export const useStatus = () => useQuery({ queryKey: ['status'], queryFn: () => request<StatusResponse>('status') });
