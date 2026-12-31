import {
  faCalendarDays, faGear, faNewspaper, faRankingStar, faTableCellsLarge, type IconDefinition,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, NavLink, Outlet, Route, Routes, useLocation } from 'react-router';
import { useLogin, useMetaQuery, useSession, useSettingsQuery } from './api.ts';
import { PlayerScreen, TeamScreen } from './screens/Details.tsx';
import { Schedule } from './screens/Schedule.tsx';
import { Scores } from './screens/Scores.tsx';
import { Settings } from './screens/Settings.tsx';
import { Standings } from './screens/Standings.tsx';
import { buttonClass, ErrorMessage, Message, Page, ScreenHeader } from './ui.tsx';

export function App() {
  const session = useSession();
  if (session.data && !session.data.authenticated) return <Login />;
  if (session.data) return <SignedIn />;
  return session.error ? <ErrorMessage error={session.error} retry={session.refetch} /> : <Splash />;
}

function SignedIn() {
  const meta = useMetaQuery();
  const settings = useSettingsQuery();
  const reduceMotion = settings.data?.reduceMotion ?? false;
  useEffect(() => {
    document.documentElement.classList.toggle('reduce-motion', reduceMotion);
  }, [reduceMotion]);

  if (!meta.data || !settings.data) {
    const failed = [meta, settings].find((q) => q.error && !q.data);
    return failed ? <ErrorMessage error={failed.error!} retry={() => { void meta.refetch(); void settings.refetch(); }} /> : <Splash />;
  }
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route path="/scores" element={<Scores />} />
        <Route path="/standings" element={<Standings />} />
        <Route path="/schedule" element={<Schedule />} />
        <Route path="/news" element={<News />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/team/:league/:id" element={<TeamScreen />} />
        <Route path="/player/:league/:id" element={<PlayerScreen />} />
        <Route path="*" element={<Navigate to="/scores" replace />} />
      </Route>
    </Routes>
  );
}

const SCREENS: { path: string; label: string; icon: IconDefinition }[] = [
  { path: '/scores', label: 'Scores', icon: faTableCellsLarge },
  { path: '/standings', label: 'Standings', icon: faRankingStar },
  { path: '/schedule', label: 'Schedule', icon: faCalendarDays },
  { path: '/news', label: 'News', icon: faNewspaper },
  { path: '/settings', label: 'Settings', icon: faGear },
];

/** Bottom tabs on phones, a side rail on larger screens. */
function Shell() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [pathname]);
  const index = SCREENS.findIndex((s) => pathname.startsWith(s.path));
  return (
    <div className="pb-[calc(4rem+env(safe-area-inset-bottom))] lg:pb-0 lg:pl-56">
      <Outlet />
      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-ground/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-lg lg:inset-y-0 lg:right-auto lg:w-56 lg:border-t-0 lg:border-r lg:px-3 lg:pb-0"
      >
        <div className="hidden h-20 items-center gap-3 px-3 lg:flex">
          <img src="/icon.svg" alt="" className="size-9" />
          <span className="text-xl font-extrabold">Blitz</span>
        </div>
        <div className="relative grid grid-cols-5 lg:block">
          {index >= 0 && (
            <>
              <span aria-hidden style={{ translate: `${index * 100}% 0` }} className="absolute top-0 left-0 flex w-1/5 justify-center transition-[translate] duration-300 ease-out lg:hidden">
                <span className="h-[3px] w-10 rounded-b-full bg-volt" />
              </span>
              <span aria-hidden style={{ translate: `0 ${index * 100}%` }} className="absolute inset-x-0 top-0 hidden h-12 rounded-xl bg-volt/15 transition-[translate] duration-300 ease-out lg:block" />
            </>
          )}
          {SCREENS.map(({ path, label, icon }) => (
            <NavLink
              key={path}
              to={path}
              className={({ isActive }) =>
                `press relative flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-semibold -outline-offset-2 lg:h-12 lg:flex-row lg:justify-start lg:gap-3.5 lg:px-4 lg:text-[15px] ${
                  isActive ? 'text-ink' : 'text-muted hover:text-ink'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <FontAwesomeIcon icon={icon} fixedWidth className={`text-lg ${isActive ? 'nav-on text-volt-soft' : ''}`} />
                  {label}
                </>
              )}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}

function News() {
  return (
    <>
      <ScreenHeader title="News" />
      <Page>
        <Message icon={faNewspaper} title="News screen coming soon" />
      </Page>
    </>
  );
}

function Splash() {
  return (
    <div role="status" aria-label="Loading" className="grid min-h-dvh place-items-center">
      <img src="/icon.svg" alt="" className="skeleton size-20" />
    </div>
  );
}

function Login() {
  const login = useLogin();
  const [passcode, setPasscode] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    login.mutate(passcode);
  };
  return (
    <main className="grid min-h-dvh place-items-center px-6">
      <form onSubmit={submit} className="screen-in w-full max-w-xs">
        <img src="/icon.svg" alt="" className="mx-auto size-20" />
        <h1 className="mt-5 text-center text-2xl font-bold">Blitz</h1>
        <label htmlFor="passcode" className="mt-8 mb-2 block text-sm font-medium text-muted">Passcode</label>
        <input
          id="passcode"
          type="password"
          autoComplete="current-password"
          autoFocus
          value={passcode}
          onChange={(e) => setPasscode(e.target.value)}
          aria-invalid={login.isError}
          aria-describedby="passcode-error"
          className="h-12 w-full rounded-xl border border-line bg-surface px-4 text-base outline-none focus:border-volt"
        />
        <p id="passcode-error" role="alert" className="min-h-9 pt-1.5 text-sm text-live">{login.error?.message}</p>
        <button type="submit" disabled={!passcode || login.isPending} className={`${buttonClass} w-full`}>
          {login.isPending ? 'Checking' : 'Sign in'}
        </button>
      </form>
    </main>
  );
}
