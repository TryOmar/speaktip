import { IAuthService, UserSession } from './types';

/**
 * Local single-user desktop authentication service.
 * Default zero-config provider: always returns the local_user context.
 */
export class LocalAuthService implements IAuthService {
  public readonly driver = 'local' as const;

  public async getSession(): Promise<UserSession | null> {
    return {
      userId: 'local_user',
      tenantId: 'local_tenant',
      email: 'local@desktop.internal',
      name: 'Local User',
      role: 'user',
      isAnonymous: false,
    };
  }

  public async getCurrentUser(): Promise<UserSession> {
    return this.requireSession();
  }

  public async requireSession(): Promise<UserSession> {
    const session = await this.getSession();
    if (!session) {
      throw new Error('Unauthorized');
    }
    return session;
  }
}

function extractAuthHeader(req?: unknown): string | null {
  if (!req || typeof req !== 'object') return null;
  const r = req as Record<string, unknown>;
  if (r.headers && typeof r.headers === 'object') {
    const h = r.headers as Record<string, unknown>;
    if (typeof h.get === 'function') {
      const val = (h.get as (name: string) => unknown)('authorization');
      return typeof val === 'string' ? val : null;
    }
    const val = h.authorization;
    return typeof val === 'string' ? val : null;
  }
  return null;
}

/**
 * Cloud Supabase Authentication Service.
 * Decodes JWT bearer tokens and maps tenant claims to UserSession.
 */
export class SupabaseAuthService implements IAuthService {
  public readonly driver = 'supabase' as const;
  private jwtSecret?: string;

  constructor(options?: { jwtSecret?: string }) {
    this.jwtSecret = options?.jwtSecret || process.env.SUPABASE_JWT_SECRET;
  }

  public async getSession(req?: unknown): Promise<UserSession | null> {
    const authHeader = extractAuthHeader(req);
    if (!authHeader) return null;

    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match) return null;

    const token = match[1];
    try {
      // Decode JWT payload (base64url)
      const parts = token.split('.');
      if (parts.length < 2) return null;
      const payloadStr = Buffer.from(parts[1], 'base64url').toString('utf8');
      const payload = JSON.parse(payloadStr);

      // Check token expiration claim if present
      if (typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now()) {
        return null;
      }

      const userId = payload.sub || payload.user_id;
      if (!userId) return null;

      const tenantId = payload.org_id || payload.tenant_id || payload.app_metadata?.tenant_id || `tenant_${userId}`;

      return {
        userId,
        tenantId,
        email: payload.email || null,
        name: payload.user_metadata?.full_name || payload.name || 'Cloud User',
        role: payload.role === 'admin' ? 'admin' : payload.role === 'coach' ? 'coach' : 'user',
        isAnonymous: Boolean(payload.is_anonymous),
      };
    } catch {
      return null;
    }
  }

  public async getCurrentUser(req?: unknown): Promise<UserSession> {
    return this.requireSession(req);
  }

  public async requireSession(req?: unknown): Promise<UserSession> {
    const session = await this.getSession(req);
    if (!session) {
      throw new Error('401 Unauthorized: Valid Supabase JWT required');
    }
    return session;
  }
}

/**
 * Cloud Clerk Authentication Service.
 */
export class ClerkAuthService implements IAuthService {
  public readonly driver = 'clerk' as const;

  public async getSession(req?: unknown): Promise<UserSession | null> {
    const authHeader = extractAuthHeader(req);
    if (!authHeader) return null;

    const token = authHeader.replace(/^Bearer\s+/i, '');
    try {
      const parts = token.split('.');
      if (parts.length < 2) return null;
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));

      // Check token expiration claim if present
      if (typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now()) {
        return null;
      }

      const userId = payload.sub;
      if (!userId) return null;

      const tenantId = payload.org_id || `tenant_${userId}`;

      return {
        userId,
        tenantId,
        email: payload.email,
        name: payload.name || 'Clerk User',
        role: payload.org_role === 'org:admin' ? 'admin' : 'user',
        isAnonymous: false,
      };
    } catch {
      return null;
    }
  }

  public async getCurrentUser(req?: unknown): Promise<UserSession> {
    return this.requireSession(req);
  }

  public async requireSession(req?: unknown): Promise<UserSession> {
    const session = await this.getSession(req);
    if (!session) {
      throw new Error('401 Unauthorized: Valid Clerk session required');
    }
    return session;
  }
}
