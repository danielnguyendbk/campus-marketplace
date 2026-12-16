import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs/promises';
import * as path from 'path';
import {
  deleteSupabaseObject,
  downloadSupabaseObject,
  getSupabasePrivateBucket,
  isSupabaseStorageEnabled,
  uploadSupabaseObject,
} from '../../../common/storage/supabase-storage.client';

export const CHAT_ATTACHMENT_MAX_SIZE = 10 * 1024 * 1024; // 10 MB = 10485760 bytes

export const CHAT_ATTACHMENT_ALLOWED_MIMES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain',
];

export interface StoredAttachmentResult {
  storageKey: string;
  fileName: string;
  sizeBytes: number;
  mimeType: string;
}

@Injectable()
export class ChatAttachmentStorageService {
  private readonly logger = new Logger(ChatAttachmentStorageService.name);
  private readonly baseStorageDir: string;

  constructor() {
    this.baseStorageDir = path.resolve(
      process.cwd(),
      process.env.STORAGE_LOCAL_DIR || 'storage/private',
    );
  }

  isMimeAllowed(mimeType: string): boolean {
    return CHAT_ATTACHMENT_ALLOWED_MIMES.includes(mimeType.toLowerCase());
  }

  async saveAttachment(
    conversationId: string,
    file: { buffer?: Buffer; originalname: string; mimetype: string; size: number },
  ): Promise<StoredAttachmentResult> {
    const rawName = path.basename(file.originalname).replace(/[^a-zA-Z0-9._-]/g, '_');
    const sanitizedFileName = rawName || 'attachment.dat';
    const uniqueId = crypto.randomUUID();
    const storageKey = `attachments/${conversationId}/${uniqueId}_${sanitizedFileName}`;

    if (process.env.NODE_ENV !== 'test' && file.buffer?.length) {
      if (isSupabaseStorageEnabled()) {
        await uploadSupabaseObject(
          getSupabasePrivateBucket(),
          storageKey,
          file.buffer,
          file.mimetype || 'application/octet-stream',
        );
      } else {
        const fullPath = path.join(this.baseStorageDir, storageKey);
        const dir = path.dirname(fullPath);
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(fullPath, file.buffer);
      }
    }

    this.logger.log(`Stored chat attachment at storage key: ${storageKey}`);

    return {
      storageKey,
      fileName: sanitizedFileName,
      sizeBytes: file.size,
      mimeType: file.mimetype,
    };
  }

  extractFileName(storageKey: string): string | null {
    const base = path.basename(storageKey);
    // Format is `${uniqueId}_${sanitizedFileName}`
    const underscoreIdx = base.indexOf('_');
    if (underscoreIdx !== -1 && underscoreIdx < base.length - 1) {
      return base.substring(underscoreIdx + 1);
    }
    return base || null;
  }

  generateDownloadUrl(conversationId: string, attachmentId: string): string {
    return `/api/v1/conversations/${conversationId}/attachments/${attachmentId}/content`;
  }

  private resolveSafeAttachmentPath(storageKey: string): string | null {
    const normalizedKey = storageKey.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!normalizedKey.startsWith('attachments/')) {
      return null;
    }

    const attachmentsRoot = path.resolve(this.baseStorageDir, 'attachments');
    const resolvedTarget = path.resolve(this.baseStorageDir, normalizedKey);
    if (!resolvedTarget.startsWith(`${attachmentsRoot}${path.sep}`)) {
      return null;
    }

    return resolvedTarget;
  }

  /**
   * Reads binary attachment bytes from private storage strictly inside `attachments/`.
   */
  async readAttachment(storageKey: string): Promise<Buffer> {
    const resolvedTarget = this.resolveSafeAttachmentPath(storageKey);
    if (!resolvedTarget) {
      this.logger.warn(`Blocked unsafe attachment read path: ${storageKey}`);
      throw new NotFoundException({
        code: 'ATTACHMENT_FILE_NOT_FOUND',
        message: 'Không tìm thấy nội dung tệp đính kèm.',
      });
    }

    if (isSupabaseStorageEnabled()) {
      const normalizedKey = storageKey.replace(/\\/g, '/').replace(/^\/+/, '');
      const downloaded = await downloadSupabaseObject(
        getSupabasePrivateBucket(),
        normalizedKey,
      );
      if (!downloaded) {
        throw new NotFoundException({
          code: 'ATTACHMENT_FILE_NOT_FOUND',
          message: 'Không tìm thấy nội dung tệp đính kèm.',
        });
      }
      return downloaded.buffer;
    }

    try {
      return await fs.readFile(resolvedTarget);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
        throw new NotFoundException({
          code: 'ATTACHMENT_FILE_NOT_FOUND',
          message: 'Không tìm thấy nội dung tệp đính kèm.',
        });
      }
      throw error;
    }
  }

  /**
   * Deletes an attachment object by its storageKey (idempotent when file is already absent).
   * Only keys under the `attachments/` prefix are ever deleted so that post images
   * (`posts/...`) and student evidences (`evidences/...`, `student-cards/...`) can never
   * be removed by chat retention.
   */
  async deleteAttachment(storageKey: string): Promise<boolean> {
    const resolvedTarget = this.resolveSafeAttachmentPath(storageKey);
    if (!resolvedTarget) {
      this.logger.warn(`Blocked non-chat or unsafe attachment deletion key: ${storageKey}`);
      return false;
    }

    if (process.env.NODE_ENV === 'test') {
      return true;
    }

    if (isSupabaseStorageEnabled()) {
      const normalizedKey = storageKey.replace(/\\/g, '/').replace(/^\/+/, '');
      return deleteSupabaseObject(getSupabasePrivateBucket(), normalizedKey);
    }

    try {
      await fs.unlink(resolvedTarget);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return true;
      }
      this.logger.warn(
        `Failed to delete attachment ${storageKey}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }
}

