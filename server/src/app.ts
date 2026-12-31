import { existsSync } from 'node:fs';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import type { MetaResponse, SessionResponse, StatusResponse } from '../../shared/types.ts';
import { ApiSports } from './apisports.ts';
import { Auth, COOKIE, SESSION_LENGTH } from './auth.ts';
import { Cache } from './cache.ts';
import { allTeams, conferencesIn } from './catalog.ts';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { Espn, NotFound } from './espn.ts';
import type { Http } from './http.ts';
import { isLeague, LEAGUES, LEAGUE_IDS } from './leagues.ts';
import { getSettings, updateSettings } from './settings.ts';
import { parseTeamKey, Sports } from './sports.ts';
import { isTimeZone } from './time.ts';

export interface AppDeps {
  config: Config;
  db: Db;
  http: Http;
  now?: () => number;
}

const PUBLIC = new Set(['/api/session', '/api/login']);

export function createApp({ config, db, http, now = Date.now }: AppDeps): { app: FastifyInstance; cache: Cache } {
  const cache = new Cache(db, now);
  const api = new ApiSports({ db, cache, http, config, now });
  const espn = new Espn({ cache, http, now });
  const sports = new Sports({ api, espn, config, now });
  const auth = new Auth(db, config.passcode, now);

  // Caddy is the only thing in front of the container, so trust one hop.
  const app = fastify({ trustProxy: (_address, hop) => hop === 0, logger: false });
  app.register(cookie);

  app.setErrorHandler((error: Error & { statusCode?: number }, _req, reply) => {
    if (error instanceof NotFound) return reply.code(404).send({ error: 'Not found' });
    if (error.statusCode && error.statusCode < 500) return reply.code(error.statusCode).send({ error: error.message });
    console.error(error);
    return reply.code(502).send({ error: 'The data source is unavailable right now.' });
  });

  app.addHook('onRequest', async (req, reply) => {
    const path = req.url.split('?')[0]!;
    if (!path.startsWith('/api/')) return;
    reply.header('cache-control', 'no-store');
    if (!PUBLIC.has(path) && !auth.valid(req.cookies[COOKIE])) {
      return reply.code(401).send({ error: 'Passcode required' });
    }
  });

  const bad = (reply: FastifyReply, error: string) => reply.code(400).send({ error });

  app.get('/healthz', async () => ({ ok: true }));

  app.get('/api/session', async (req): Promise<SessionResponse> => ({
    authenticated: auth.valid(req.cookies[COOKIE]),
    passcodeRequired: auth.required,
  }));

  app.post<{ Body: { passcode?: unknown } | null }>('/api/login', async (req, reply) => {
    if (auth.locked(req.ip)) return reply.code(429).send({ error: 'Too many attempts. Try again in 15 minutes.' });
    const token = auth.login(req.ip, String(req.body?.passcode ?? ''));
    if (!token) return reply.code(401).send({ error: 'Wrong passcode' });
    reply.setCookie(COOKIE, token, {
      path: '/',
      httpOnly: true,
      sameSite: 'strict',
      secure: req.protocol === 'https',
      maxAge: SESSION_LENGTH / 1000,
    });
    return { ok: true };
  });

  app.post('/api/logout', async (_req, reply) => {
    reply.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/meta', async (): Promise<MetaResponse> => ({
    leagues: LEAGUE_IDS.map((id) => ({
      id,
      name: LEAGUES[id].name,
      college: LEAGUES[id].college,
      conferences: conferencesIn(id),
    })),
    teams: allTeams(),
  }));

  app.get('/api/settings', async () => getSettings(db));
  app.put<{ Body: Record<string, unknown> | null }>('/api/settings', async (req, reply) => {
    if (!req.body || typeof req.body !== 'object') return bad(reply, 'Expected a JSON object');
    return updateSettings(db, req.body);
  });

  app.get<{ Querystring: { league?: string; conference?: string; tz?: string } }>('/api/scores', async (req, reply) => {
    const { league, conference, tz = 'America/New_York' } = req.query;
    if (!isTimeZone(tz)) return bad(reply, 'Unknown time zone');
    if (league === 'favorites') {
      const { favorites } = getSettings(db);
      const leagues = [...new Set(favorites.map((k) => parseTeamKey(k)?.league).filter((l) => l !== undefined))];
      return sports.scores(leagues, tz, { favorites });
    }
    if (!isLeague(league)) return bad(reply, 'Unknown league');
    return sports.scores([league], tz, { conference });
  });

  app.get<{ Querystring: { league?: string; view?: string } }>('/api/standings', async (req, reply) => {
    const { league, view } = req.query;
    if (!isLeague(league)) return bad(reply, 'Unknown league');
    return sports.standings(league, view === 'top25' && LEAGUES[league].college ? 'top25' : 'table');
  });

  app.get<{ Querystring: { month?: string } }>('/api/schedule', async (req, reply) => {
    const { month = '' } = req.query;
    if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) return bad(reply, 'Expected month as YYYY-MM');
    return sports.schedule(month, getSettings(db).favorites);
  });

  app.get<{ Params: { league: string; id: string }; Querystring: { start?: string; home?: string; away?: string } }>(
    '/api/games/:league/:id/boxscore',
    async (req, reply) => {
      const { league, id } = req.params;
      const { start = '', home, away } = req.query;
      if (!isLeague(league) || Number.isNaN(Date.parse(start))) return bad(reply, 'Unknown game');
      return sports.boxScore(league, { id, start, teams: [home, away].filter((t) => t !== undefined) });
    },
  );

  app.get<{ Params: { league: string; id: string } }>('/api/teams/:league/:id', async (req, reply) => {
    const { league, id } = req.params;
    if (!isLeague(league)) return bad(reply, 'Unknown league');
    return sports.teamPage(league, id);
  });

  app.get<{ Params: { league: string; id: string } }>('/api/teams/:league/:id/schedule', async (req, reply) => {
    const { league, id } = req.params;
    if (!isLeague(league)) return bad(reply, 'Unknown league');
    return sports.teamSchedule(league, id);
  });

  app.get<{ Params: { league: string; id: string } }>('/api/players/:league/:id', async (req, reply) => {
    const { league, id } = req.params;
    if (!isLeague(league) || !/^\d+$/.test(id)) return bad(reply, 'Unknown player');
    return espn.player(league, id);
  });

  app.get('/api/status', async (): Promise<StatusResponse> => ({
    mode: config.mock ? 'mock' : 'prod',
    apiSportsKey: config.apiSportsKey !== null,
    quotas: api.quotas(),
    blocked: api.blocked(),
  }));

  if (existsSync(config.webDir)) {
    app.register(fastifyStatic, {
      root: config.webDir,
      cacheControl: false,
      setHeaders: (reply, path) => {
        // Hashed assets never change; everything else must be revalidated so updates arrive.
        const hashed = /[\\/]assets[\\/]/.test(path);
        reply.header('cache-control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
  }
  app.setNotFoundHandler((req, reply) => {
    if (req.method === 'GET' && !req.url.startsWith('/api/') && existsSync(config.webDir)) return reply.sendFile('index.html');
    return reply.code(404).send({ error: 'Not found' });
  });

  return { app, cache };
}
