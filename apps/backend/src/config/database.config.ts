import { PoolConfig } from 'pg';
import * as fs from 'fs';
import * as path from 'path';

export interface DatabaseSslOptions {
  rejectUnauthorized: boolean;
  ca?: string;
}

/**
 * Resolves the CA certificate from environment variables or known project paths.
 * Supports inline PEM (PGSSL_CA) or path to certificate file (PGSSL_CA_PATH).
 */
export function resolveCaCertificate(explicitOnly = false): string | undefined {
  if (process.env.PGSSL_CA && process.env.PGSSL_CA.trim().length > 0) {
    return process.env.PGSSL_CA.trim();
  }

  const candidatePaths: (string | undefined)[] = explicitOnly
    ? [process.env.PGSSL_CA_PATH]
    : [
        process.env.PGSSL_CA_PATH,
        path.resolve(__dirname, '../../../../database/supabase-ca.crt'),
        path.resolve(__dirname, '../../../database/supabase-ca.crt'),
        path.resolve(__dirname, '../../database/supabase-ca.crt'),
        path.resolve(process.cwd(), 'database/supabase-ca.crt'),
        path.resolve(process.cwd(), '../../database/supabase-ca.crt'),
      ];

  for (const candidate of candidatePaths) {
    if (candidate && fs.existsSync(candidate)) {
      try {
        const cert = fs.readFileSync(candidate, 'utf-8').trim();
        if (cert.length > 0) {
          return cert;
        }
      } catch {
        // Continue checking fallback candidates
      }
    }
  }

  return undefined;
}

/**
 * Computes SSL configuration ensuring strict TLS verification for remote connections.
 * AUDIT-04 / Condition 5: Remote PostgreSQL MUST verify TLS certificates by default (rejectUnauthorized: true).
 */
export function getSslConfig(connectionString?: string): DatabaseSslOptions | undefined {
  const isExplicitlyDisabled = process.env.PGSSL === 'false';
  const isRemoteOrSupabase =
    Boolean(
      connectionString &&
        (connectionString.includes('supabase') ||
          (!connectionString.includes('localhost') && !connectionString.includes('127.0.0.1'))),
    ) ||
    Boolean(
      process.env.PGHOST &&
        process.env.PGHOST !== 'localhost' &&
        process.env.PGHOST !== '127.0.0.1',
    );

  const shouldUseSsl = isRemoteOrSupabase || process.env.PGSSL === 'true';

  if (!shouldUseSsl || (isExplicitlyDisabled && !isRemoteOrSupabase)) {
    return undefined;
  }

  // Reject unauthorized certificates.
  // AUDIT-04 / Condition 5: Remote PostgreSQL MUST verify TLS certificates.
  // Disabling certificate verification (rejectUnauthorized: false) is strictly forbidden for remote connections.
  let rejectUnauthorized = true;
  if (!isRemoteOrSupabase) {
    // For local non-remote connections testing SSL, allow override if explicitly set
    rejectUnauthorized = process.env.PGSSL_REJECT_UNAUTHORIZED !== 'false';
  }
  const isSupabaseTarget = Boolean(
    connectionString?.includes('supabase') || process.env.PGHOST?.includes('supabase'),
  );
  // Only auto-load the bundled Supabase Root CA for Supabase endpoints; other remote hosts
  // (e.g., Neon) use system root CAs unless PGSSL_CA / PGSSL_CA_PATH is explicitly set.
  const ca = resolveCaCertificate(!isSupabaseTarget);

  return {
    rejectUnauthorized,
    ...(ca ? { ca } : {}),
  };
}

export const getDatabaseConfig = (): PoolConfig => {
  const connectionString = process.env.DATABASE_URL?.trim();
  const sslConfig = getSslConfig(connectionString);

  if (connectionString && connectionString !== '') {
    return {
      connectionString,
      ssl: sslConfig,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
    };
  }

  return {
    host: process.env.PGHOST || 'localhost',
    port: parseInt(process.env.PGPORT || '5432', 10),
    user: process.env.PGUSER || 'postgres',
    password: process.env.PGPASSWORD || 'postgres',
    database: process.env.PGDATABASE || 'postgres',
    ssl: sslConfig,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  };
};
