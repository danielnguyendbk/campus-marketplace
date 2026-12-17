import {
  BadRequestException,
  Injectable,
  Logger,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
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

export const REPORT_EVIDENCE_MAX_FILES = 5;
export const REPORT_EVIDENCE_MAX_BYTES = 5 * 1024 * 1024; // 5 MB
export const REPORT_EVIDENCE_ALLOWED_MIMES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;

export type ReportEvidenceMimeType =
  (typeof REPORT_EVIDENCE_ALLOWED_MIMES)[number];

export interface ReportEvidenceMetadata {
  index: number;
  fileName: string;
  mimeType: ReportEvidenceMimeType;
  downloadUrl: string;
}

export interface ReportEvidenceFileContent {
  buffer: Buffer;
  fileName: string;
  mimeType: ReportEvidenceMimeType;
}

const REPORT_EVIDENCE_PREFIX = 'report-evidences/';
const UUID_FILENAME_PREFIX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}_/i;

@Injectable()
export class ReportEvidenceStorageService {
  private readonly logger = new Logger(ReportEvidenceStorageService.name);
  private readonly baseStorageDir: string;

  constructor() {
    this.baseStorageDir = path.resolve(
      process.cwd(),
      process.env.STORAGE_LOCAL_DIR || 'storage/private',
    );
  }

  /**
   * Validates seller evidence files against count, MIME allowlist, and size limits.
   */
  validateFiles(files: Express.Multer.File[]): void {
    if (!files || files.length === 0) {
      return;
    }

    if (files.length > REPORT_EVIDENCE_MAX_FILES) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: `Chỉ được tải lên tối đa ${REPORT_EVIDENCE_MAX_FILES} tệp chứng cứ.`,
        details: [
          {
            field: 'evidences',
            message: `Tối đa ${REPORT_EVIDENCE_MAX_FILES} tệp chứng cứ.`,
          },
        ],
      });
    }

    for (const file of files) {
      const mime = (file.mimetype || '').toLowerCase();
      if (
        !REPORT_EVIDENCE_ALLOWED_MIMES.includes(
          mime as (typeof REPORT_EVIDENCE_ALLOWED_MIMES)[number],
        )
      ) {
        throw new UnsupportedMediaTypeException({
          code: 'UNSUPPORTED_MEDIA_TYPE',
          message:
            'Định dạng tệp chứng cứ không được hỗ trợ. Chỉ chấp nhận JPEG, PNG, WebP hoặc PDF.',
        });
      }

      if (file.size <= 0) {
        throw new BadRequestException({
          code: 'VALIDATION_FAILED',
          message: 'Tệp chứng cứ không được rỗng.',
          details: [
            {
              field: 'evidences',
              message: 'Kích thước tệp chứng cứ phải lớn hơn 0 byte.',
            },
          ],
        });
      }

      if (file.size > REPORT_EVIDENCE_MAX_BYTES) {
        throw new PayloadTooLargeException({
          code: 'PAYLOAD_TOO_LARGE',
          message: 'Kích thước mỗi tệp chứng cứ không được vượt quá 5 MB.',
        });
      }

      if (
        file.buffer &&
        file.buffer.length > 0 &&
        !this.matchesMagicBytes(mime, file.buffer)
      ) {
        throw new UnsupportedMediaTypeException({
          code: 'UNSUPPORTED_MEDIA_TYPE',
          message:
            'Nội dung tệp chứng cứ không khớp với định dạng được phép (JPEG, PNG, WebP hoặc PDF).',
        });
      }
    }
  }

  /**
   * Checks the leading magic bytes so a spoofed `Content-Type` header cannot
   * smuggle an executable/HTML payload past the MIME allowlist.
   */
  private matchesMagicBytes(mime: string, buffer: Buffer): boolean {
    switch (mime) {
      case 'image/jpeg':
        return (
          buffer.length >= 3 &&
          buffer[0] === 0xff &&
          buffer[1] === 0xd8 &&
          buffer[2] === 0xff
        );
      case 'image/png':
        return (
          buffer.length >= 8 &&
          buffer
            .subarray(0, 8)
            .equals(
              Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
            )
        );
      case 'image/webp':
        return (
          buffer.length >= 12 &&
          buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
          buffer.subarray(8, 12).toString('ascii') === 'WEBP'
        );
      case 'application/pdf':
        return (
          buffer.length >= 5 &&
          buffer.subarray(0, 5).toString('ascii') === '%PDF-'
        );
      default:
        return false;
    }
  }

  /**
   * Persists seller evidence files under private prefix `report-evidences/{reportId}/...`
   * isolated from chat `attachments/`, `posts/`, and `student-cards/`/`evidences/`.
   */
  async saveEvidences(
    reportId: string,
    files: Express.Multer.File[],
  ): Promise<string[]> {
    if (!files || files.length === 0) {
      return [];
    }

    const savedKeys: string[] = [];
    const evidencesRoot = path.resolve(this.baseStorageDir, 'report-evidences');

    try {
      for (const file of files) {
        const rawName = path
          .basename(file.originalname || 'evidence.dat')
          .replace(/[^a-zA-Z0-9._-]/g, '_');
        const sanitizedName = rawName || 'evidence.dat';
        const storageKey = `${REPORT_EVIDENCE_PREFIX}${reportId}/${crypto.randomUUID()}_${sanitizedName}`;

        const resolvedTarget = path.resolve(this.baseStorageDir, storageKey);
        if (!resolvedTarget.startsWith(`${evidencesRoot}${path.sep}`)) {
          throw new BadRequestException({
            code: 'VALIDATION_FAILED',
            message: 'Tên tệp chứng cứ không hợp lệ.',
          });
        }

        if (process.env.NODE_ENV !== 'test' && file.buffer?.length) {
          if (isSupabaseStorageEnabled()) {
            await uploadSupabaseObject(
              getSupabasePrivateBucket(),
              storageKey,
              file.buffer,
              file.mimetype || 'application/octet-stream',
            );
          } else {
            await fs.mkdir(path.dirname(resolvedTarget), { recursive: true });
            await fs.writeFile(resolvedTarget, file.buffer);
          }
        }

        savedKeys.push(storageKey);
      }

      return savedKeys;
    } catch (error) {
      await Promise.all(savedKeys.map((key) => this.deleteEvidence(key)));
      throw error;
    }
  }

  /**
   * Deletes an evidence object strictly inside `report-evidences/`.
   * Used for best-effort cleanup when a DB transaction rolls back.
   */
  async deleteEvidence(storageKey: string): Promise<boolean> {
    const normalizedKey = storageKey.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!normalizedKey.startsWith(REPORT_EVIDENCE_PREFIX)) {
      this.logger.warn(`Blocked non-report evidence deletion key: ${storageKey}`);
      return false;
    }

    const evidencesRoot = path.resolve(this.baseStorageDir, 'report-evidences');
    const resolvedTarget = path.resolve(this.baseStorageDir, normalizedKey);
    if (!resolvedTarget.startsWith(`${evidencesRoot}${path.sep}`)) {
      this.logger.warn(
        `Blocked unsafe report evidence deletion path: ${storageKey}`,
      );
      return false;
    }

    if (process.env.NODE_ENV === 'test') {
      return true;
    }

    if (isSupabaseStorageEnabled()) {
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
        `Failed to delete report evidence ${storageKey}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }

  /**
   * Builds safe public-facing metadata for Admin report detail responses without
   * ever exposing raw filesystem / storage paths.
   */
  extractEvidenceMetadata(
    reportId: string,
    storageKeys: readonly string[] | null | undefined,
  ): ReportEvidenceMetadata[] {
    if (!Array.isArray(storageKeys) || storageKeys.length === 0) {
      return [];
    }

    return storageKeys.map((storageKey, index) => {
      const { fileName, mimeType } = this.describeStorageKey(storageKey, index);
      return {
        index,
        fileName,
        mimeType,
        downloadUrl: `/api/v1/admin/reports/${encodeURIComponent(reportId)}/evidences/${index}`,
      };
    });
  }

  /**
   * Safely reads an evidence file strictly scoped to `report-evidences/{reportId}/`.
   * Blocks path traversal and cross-report key reads.
   */
  async readEvidence(
    reportId: string,
    storageKey: string,
    index = 0,
  ): Promise<ReportEvidenceFileContent | null> {
    const normalizedKey = storageKey.replace(/\\/g, '/').replace(/^\/+/, '');
    const expectedPrefix = `${REPORT_EVIDENCE_PREFIX}${reportId}/`;
    if (!normalizedKey.startsWith(expectedPrefix)) {
      this.logger.warn(
        `Blocked report evidence read outside report prefix (${reportId}): ${storageKey}`,
      );
      return null;
    }

    const reportRoot = path.resolve(
      this.baseStorageDir,
      'report-evidences',
      reportId,
    );
    const resolvedTarget = path.resolve(this.baseStorageDir, normalizedKey);
    if (!resolvedTarget.startsWith(`${reportRoot}${path.sep}`)) {
      this.logger.warn(
        `Blocked unsafe report evidence read path (${reportId}): ${storageKey}`,
      );
      return null;
    }

    const { fileName, mimeType } = this.describeStorageKey(
      normalizedKey,
      index,
    );

    if (isSupabaseStorageEnabled()) {
      const downloaded = await downloadSupabaseObject(
        getSupabasePrivateBucket(),
        normalizedKey,
      );
      if (!downloaded || downloaded.buffer.length === 0) {
        return null;
      }
      return { buffer: downloaded.buffer, fileName, mimeType };
    }

    try {
      const buffer = await fs.readFile(resolvedTarget);
      if (buffer.length === 0) {
        return null;
      }
      return { buffer, fileName, mimeType };
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return null;
      }
      throw error;
    }
  }

  private describeStorageKey(
    storageKey: string,
    index: number,
  ): { fileName: string; mimeType: ReportEvidenceMimeType } {
    const baseName = path.posix.basename(storageKey.replace(/\\/g, '/'));
    const stripped = baseName.replace(UUID_FILENAME_PREFIX, '').trim();
    const ext = path.posix.extname(stripped || baseName).toLowerCase();
    const mimeType = this.inferMimeType(ext);
    const fallbackExt =
      mimeType === 'application/pdf'
        ? '.pdf'
        : mimeType === 'image/jpeg'
          ? '.jpg'
          : mimeType === 'image/webp'
            ? '.webp'
            : '.png';
    const fileName = stripped || `evidence-${index + 1}${fallbackExt}`;
    return { fileName, mimeType };
  }

  private inferMimeType(ext: string): ReportEvidenceMimeType {
    switch (ext) {
      case '.jpg':
      case '.jpeg':
        return 'image/jpeg';
      case '.webp':
        return 'image/webp';
      case '.pdf':
        return 'application/pdf';
      case '.png':
      default:
        return 'image/png';
    }
  }
}
