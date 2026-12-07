import { Injectable } from '@nestjs/common';
import { PaginatedResult } from '../../common/interfaces/api-response.interface';
import { AdminAuditLogDto, AdminAuditLogRow } from './admin-audit-logs.types';
import { ListAdminAuditLogsDto } from './dto/admin-audit-logs.dto';
import { AdminAuditLogsRepository } from './repositories/admin-audit-logs.repository';

const REDACTED_DETAIL_KEYS = new Set([
  'password',
  'passwordhash',
  'secret',
  'token',
  'accesstoken',
  'refreshtoken',
  'otp',
  'codehash',
  'cardimageref',
  'cardimageurl',
  'messagecontent',
  'chatcontent',
]);

@Injectable()
export class AdminAuditLogsService {
  constructor(private readonly adminAuditLogsRepository: AdminAuditLogsRepository) {}

  async listAuditLogs(query: ListAdminAuditLogsDto): Promise<PaginatedResult<AdminAuditLogDto>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const { items, total } = await this.adminAuditLogsRepository.listAuditLogs({
      page,
      limit,
      targetType: query.targetType,
      targetId: query.targetId,
    });

    return {
      data: items.map((row) => this.toDto(row)),
      meta: {
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    };
  }

  private toDto(row: AdminAuditLogRow): AdminAuditLogDto {
    const dto: AdminAuditLogDto = {
      id: row.id,
      actorType: row.actor_type,
      action: row.action,
      targetType: row.target_type,
      targetId: row.target_id,
      createdAt: new Date(row.created_at).toISOString(),
    };

    if (row.actor_id) {
      dto.actorId = row.actor_id;
    }

    const parsedDetails = this.parseAndSanitizeDetails(row.details);
    if (parsedDetails) {
      dto.details = parsedDetails;
    }

    return dto;
  }

  private parseAndSanitizeDetails(
    raw: Record<string, unknown> | string | null,
  ): Record<string, unknown> | undefined {
    if (!raw) {
      return undefined;
    }

    let obj: unknown = raw;
    if (typeof raw === 'string') {
      try {
        obj = JSON.parse(raw);
      } catch {
        return undefined;
      }
    }

    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      return undefined;
    }

    return this.sanitizeRecord(obj as Record<string, unknown>);
  }

  private sanitizeRecord(record: Record<string, unknown>): Record<string, unknown> {
    const cleaned: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(record)) {
      if (REDACTED_DETAIL_KEYS.has(key.toLowerCase())) {
        continue;
      }
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        cleaned[key] = this.sanitizeRecord(value as Record<string, unknown>);
      } else {
        cleaned[key] = value;
      }
    }
    return cleaned;
  }
}

