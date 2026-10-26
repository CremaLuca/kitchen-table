import type { Auth } from './auth/auth';
import type { AppConfig } from './config';
import type { Db } from './db';
import type { Logger } from './logger';
import type { Mailer } from './mailer';
import type { PushSender } from './push';

export interface ServiceContext {
  db: Db;
  config: AppConfig;
  now: () => Date;
}

export interface AppDeps extends ServiceContext {
  logger: Logger;
  /** Null without SMTP settings: links are then only returned to the caller. */
  mailer: Mailer | null;
  /** Null without VAPID keys: notifications are then only stored for the in-app list. */
  push: PushSender | null;
  auth: Auth;
}
