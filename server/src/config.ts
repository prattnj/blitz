import { fileURLToPath } from 'node:url';

export interface Config {
  mock: boolean;
  port: number;
  dataDir: string;
  webDir: string;
  passcode: string | null;
  apiSportsKey: string | null;
  apiSportsDailyLimit: number;
}

const fromRoot = (path: string) => fileURLToPath(new URL(`../../${path}`, import.meta.url));

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const mock = env.BLITZ_ENV !== 'prod';
  const passcode = env.BLITZ_PASSCODE || null;
  if (!mock && !passcode) {
    throw new Error('BLITZ_PASSCODE must be set when BLITZ_ENV=prod.');
  }
  return {
    mock,
    port: Number(env.PORT ?? 3000),
    dataDir: env.BLITZ_DATA_DIR ?? fromRoot('data'),
    webDir: fromRoot('web/dist'),
    passcode,
    apiSportsKey: env.API_SPORTS_KEY || null,
    apiSportsDailyLimit: Number(env.API_SPORTS_DAILY_LIMIT || 100),
  };
}
