import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import {
  getSupabasePublicBucket,
  getSupabasePublicMediaBaseUrl,
  isSupabaseStorageEnabled,
  uploadSupabaseObject,
} from './supabase-storage.client';

const MIME_TO_EXTENSION: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/**
 * Storage Service for public post images.
 * Stores object keys (`posts/<postId>/<sortOrder>-<uuid>.<ext>`) in PostgreSQL
 * and persists bytes to local disk or Supabase Storage (`STORAGE_DRIVER=supabase`),
 * resolving keys to public HTTP/HTTPS URIs without exposing raw `storageKey`.
 */
@Injectable()
export class StorageService {
  private readonly uploadsRoot: string;

  constructor() {
    this.uploadsRoot = path.resolve(
      process.cwd(),
      process.env.UPLOADS_LOCAL_DIR?.trim() || 'uploads',
    );
  }

  getPublicMediaBaseUrl(): string {
    const configured = process.env.PUBLIC_MEDIA_BASE_URL?.trim();
    if (configured) {
      return configured.replace(/\/+$/, '');
    }
    if (isSupabaseStorageEnabled()) {
      const supabasePublicUrl = getSupabasePublicMediaBaseUrl();
      if (supabasePublicUrl) {
        return supabasePublicUrl;
      }
    }
    const port = process.env.PORT?.trim() || '3000';
    return `http://localhost:${port}/uploads`;
  }

  async savePostImage(
    postId: string,
    file: Express.Multer.File,
    sortOrder: number,
  ): Promise<string> {
    const ext = MIME_TO_EXTENSION[file.mimetype] ?? 'jpg';
    const storageKey = `posts/${postId}/${sortOrder}-${randomUUID()}.${ext}`;

    if (process.env.NODE_ENV !== 'test' && file.buffer?.length) {
      if (isSupabaseStorageEnabled()) {
        await uploadSupabaseObject(
          getSupabasePublicBucket(),
          storageKey,
          file.buffer,
          file.mimetype || 'image/jpeg',
        );
      } else {
        const targetPath = path.resolve(this.uploadsRoot, storageKey);
        await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
        await fs.promises.writeFile(targetPath, file.buffer);
      }
    }

    return storageKey;
  }

  getPublicUrl(storageKey: string): string {
    if (/^https?:\/\//i.test(storageKey)) {
      return storageKey;
    }
    const normalizedKey = storageKey.replace(/^\/+/, '');
    return `${this.getPublicMediaBaseUrl()}/${normalizedKey}`;
  }
}
