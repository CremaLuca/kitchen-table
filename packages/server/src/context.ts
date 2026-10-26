import type { Auth } from './auth/auth';
import type { AppConfig } from './config';
import type { Db } from './db';
import type { Logger } from './logger';

export interface ServiceContext {
  db: Db;
  config: AppConfig;
  now: () => Date;
}

export interface AppDeps extends ServiceContext {
  logger: Logger;
  auth: Auth;
}
