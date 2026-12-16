import { Logger } from '@nestjs/common';

export type StorageDriver = 'local' | 'supabase';

export interface SupabaseStorageConfig {
  url: string;
  serviceRoleKey: string;
  publicBucket: string;
  privateBucket: string;
}

export interface DownloadedSupabaseObject {
  buffer: Buffer;
  contentType: string;
}

const logger = new Logger('SupabaseStorageClient');

/**
 * Returns the active storage driver (`local` by default, `supabase` when explicitly enabled).
 */
export function getStorageDriver(): StorageDriver {
  const raw = (process.env.STORAGE_DRIVER || 'local').trim().toLowerCase();
  return raw === 'supabase' ? 'supabase' : 'local';
}

export function isSupabaseStorageEnabled(): boolean {
  return getStorageDriver() === 'supabase';
}

export function getSupabasePublicBucket(): string {
  return process.env.SUPABASE_PUBLIC_BUCKET?.trim() || 'campus-public';
}

export function getSupabasePrivateBucket(): string {
  return process.env.SUPABASE_PRIVATE_BUCKET?.trim() || 'campus-private';
}

export function getSupabasePublicMediaBaseUrl(): string | null {
  const url = process.env.SUPABASE_URL?.trim().replace(/\/+$/, '');
  if (!url) {
    return null;
  }
  const bucket = encodeURIComponent(getSupabasePublicBucket());
  return `${url}/storage/v1/object/public/${bucket}`;
}

/**
 * Reads and validates required Supabase Storage credentials when `STORAGE_DRIVER=supabase`.
 */
export function getSupabaseStorageConfig(): SupabaseStorageConfig {
  const url = process.env.SUPABASE_URL?.trim().replace(/\/+$/, '');
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!url || !/^https?:\/\//i.test(url)) {
    throw new Error(
      'SUPABASE_URL must be set to a valid HTTP/HTTPS URL when STORAGE_DRIVER=supabase.',
    );
  }
  if (!serviceRoleKey) {
    throw new Error(
      'SUPABASE_SERVICE_ROLE_KEY must be set when STORAGE_DRIVER=supabase.',
    );
  }

  return {
    url,
    serviceRoleKey,
    publicBucket: getSupabasePublicBucket(),
    privateBucket: getSupabasePrivateBucket(),
  };
}

function encodeObjectPath(key: string): string {
  const normalized = key.replace(/\\/g, '/').replace(/^\/+/, '');
  const segments = normalized.split('/').filter((segment) => segment.length > 0);
  if (segments.length === 0 || segments.some((segment) => segment === '.' || segment === '..')) {
    throw new Error(`Invalid object storage key: ${key}`);
  }
  return segments.map((segment) => encodeURIComponent(segment)).join('/');
}

function buildAuthHeaders(
  serviceRoleKey: string,
  extra?: Record<string, string>,
): Record<string, string> {
  return {
    Authorization: `Bearer ${serviceRoleKey}`,
    apikey: serviceRoleKey,
    ...extra,
  };
}

async function isNotFoundResponse(response: Response): Promise<boolean> {
  if (response.status === 404) {
    return true;
  }
  if (response.status !== 400) {
    return false;
  }
  try {
    const bodyText = await response.text();
    const lowered = bodyText.toLowerCase();
    return lowered.includes('not_found') || lowered.includes('object not found') || lowered.includes('"404"');
  } catch {
    return false;
  }
}

/**
 * Uploads binary object bytes to a Supabase Storage bucket using the Storage REST API.
 */
export async function uploadSupabaseObject(
  bucket: string,
  key: string,
  buffer: Buffer,
  contentType: string,
): Promise<void> {
  const config = getSupabaseStorageConfig();
  const objectPath = encodeObjectPath(key);
  const endpoint = `${config.url}/storage/v1/object/${encodeURIComponent(bucket)}/${objectPath}`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: buildAuthHeaders(config.serviceRoleKey, {
      'Content-Type': contentType || 'application/octet-stream',
      'x-upsert': 'true',
    }),
    body: new Uint8Array(buffer),
  });

  if (!response.ok) {
    throw new Error(
      `Supabase Storage upload failed for bucket "${bucket}" with HTTP ${response.status}.`,
    );
  }
}

/**
 * Downloads binary object bytes from a Supabase Storage bucket. Returns null when absent.
 */
export async function downloadSupabaseObject(
  bucket: string,
  key: string,
): Promise<DownloadedSupabaseObject | null> {
  const config = getSupabaseStorageConfig();
  const objectPath = encodeObjectPath(key);
  const endpoint = `${config.url}/storage/v1/object/${encodeURIComponent(bucket)}/${objectPath}`;

  const response = await fetch(endpoint, {
    method: 'GET',
    headers: buildAuthHeaders(config.serviceRoleKey),
  });

  if (await isNotFoundResponse(response)) {
    return null;
  }

  if (!response.ok) {
    throw new Error(
      `Supabase Storage download failed for bucket "${bucket}" with HTTP ${response.status}.`,
    );
  }

  const arrayBuffer = await response.arrayBuffer();
  return {
    buffer: Buffer.from(arrayBuffer),
    contentType: response.headers.get('content-type') || 'application/octet-stream',
  };
}

/**
 * Deletes an object from a Supabase Storage bucket (idempotent when already absent).
 */
export async function deleteSupabaseObject(
  bucket: string,
  key: string,
): Promise<boolean> {
  const config = getSupabaseStorageConfig();
  const objectPath = encodeObjectPath(key);
  const endpoint = `${config.url}/storage/v1/object/${encodeURIComponent(bucket)}/${objectPath}`;

  const response = await fetch(endpoint, {
    method: 'DELETE',
    headers: buildAuthHeaders(config.serviceRoleKey),
  });

  if (await isNotFoundResponse(response)) {
    return true;
  }

  if (!response.ok) {
    logger.warn(
      `Supabase Storage delete failed for bucket "${bucket}" with HTTP ${response.status}.`,
    );
    return false;
  }

  return true;
}

