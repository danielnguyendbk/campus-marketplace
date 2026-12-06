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

export const REPORT_EVIDENCE_MAX_FILES = 5;
export const REPORT_EVIDENCE_MAX_BYTES = 5 * 1024 * 1024; // 5 MB
export const REPORT_EVIDENCE_ALLOWED_MIMES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;

const REPORT_EVIDENCE_PREFIX = 'report-evidences/';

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

      if (file.size <= 0 || file.size > REPORT_EVIDENCE_MAX_BYTES) {
        throw new PayloadTooLargeException({
          code: 'PAYLOAD_TOO_LARGE',
          message:
            'Kích thước mỗi tệp chứng cứ phải lớn hơn 0 và không vượt quá 5 MB.',
        });
      }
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
          await fs.mkdir(path.dirname(resolvedTarget), { recursive: true });
          await fs.writeFile(resolvedTarget, file.buffer);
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
}
