import {
  IStorageService,
  IDatabaseAdapter,
  IAuthService,
  IUtteranceRepository,
  ISessionRepository,
  ISrsRepository,
} from './types';
import { LocalStorageService, S3StorageService } from './storage';
import { SQLiteDatabaseAdapter, PostgresDatabaseAdapter } from './database';
import { LocalAuthService, SupabaseAuthService, ClerkAuthService } from './auth';

export * from './types';
export * from './storage';
export * from './database';
export * from './auth';

export interface ServiceContainer {
  storage: IStorageService;
  database: IDatabaseAdapter;
  auth: IAuthService;
  utterances: IUtteranceRepository;
  sessions: ISessionRepository;
  srs: ISrsRepository;
}

export interface ServiceContainerConfig {
  storageDriver?: 'local' | 's3' | 'r2';
  databaseDriver?: 'sqlite' | 'postgres';
  authDriver?: 'local' | 'supabase' | 'clerk';
}

/**
 * Creates and wires a Clean Architecture Service Container
 * adhering strictly to zero-cloud local defaults.
 */
export function createServiceContainer(config?: ServiceContainerConfig): ServiceContainer {
  const storageDriver =
    config?.storageDriver || process.env.STORAGE_DRIVER || 'local';
  const databaseDriver =
    config?.databaseDriver || process.env.DATABASE_DRIVER || 'sqlite';
  const authDriver =
    config?.authDriver || process.env.AUTH_DRIVER || 'local';

  // 1. Storage Port Adapter
  const storage: IStorageService =
    storageDriver === 's3' || storageDriver === 'r2'
      ? new S3StorageService()
      : new LocalStorageService();

  // 2. Database Port Adapter
  const database: IDatabaseAdapter =
    databaseDriver === 'postgres'
      ? new PostgresDatabaseAdapter()
      : new SQLiteDatabaseAdapter();

  // 3. Auth Port Adapter
  const auth: IAuthService =
    authDriver === 'supabase'
      ? new SupabaseAuthService()
      : authDriver === 'clerk'
      ? new ClerkAuthService()
      : new LocalAuthService();

  return {
    storage,
    database,
    auth,
    utterances: database.getUtterances(),
    sessions: database.getSessions(),
    srs: database.getSrs(),
  };
}

let globalContainer: ServiceContainer | null = null;

/**
 * Retrieves the application's active dependency injection service container.
 */
export function getServiceContainer(): ServiceContainer {
  if (!globalContainer) {
    globalContainer = createServiceContainer();
  }
  return globalContainer;
}

/**
 * Resets the active container (useful in unit testing).
 */
export function setServiceContainer(container: ServiceContainer | null): void {
  globalContainer = container;
}
