import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { AuthenticatedUser } from '../../common/auth/authenticated-user.interface';
import { PaginatedResult } from '../../common/interfaces/api-response.interface';
import { PostgresService } from '../../database/postgres.service';
import { RealtimeService } from '../realtime/realtime.service';
import {
  REPORT_EVIDENCE_MAX_FILES,
  ReportEvidenceFileContent,
  ReportEvidenceStorageService,
} from '../reports/services/report-evidence-storage.service';
import {
  AdminReportDetailDto,
  AdminReportDto,
  AdminReportRow,
} from './admin-reports.types';
import { ListAdminReportsDto, ResolveAdminReportDto } from './dto/admin-reports.dto';
import { AdminReportsRepository } from './repositories/admin-reports.repository';

@Injectable()
export class AdminReportsService {
  private readonly evidenceStorage: ReportEvidenceStorageService;

  constructor(
    private readonly postgresService: PostgresService,
    private readonly adminReportsRepository: AdminReportsRepository,
    @Optional() private readonly realtimeService?: RealtimeService,
    @Optional() evidenceStorage?: ReportEvidenceStorageService,
  ) {
    this.evidenceStorage = evidenceStorage ?? new ReportEvidenceStorageService();
  }

  async listReports(query: ListAdminReportsDto): Promise<PaginatedResult<AdminReportDto>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const { items, total } = await this.adminReportsRepository.listReports({
      page,
      limit,
      status: query.status,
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

  async getReportById(reportId: string): Promise<AdminReportDetailDto> {
    const report = await this.adminReportsRepository.findReportById(reportId);
    if (!report) {
      throw new NotFoundException({
        code: 'REPORT_NOT_FOUND',
        message: 'Không tìm thấy báo cáo vi phạm.',
      });
    }

    return this.toDetailDto(report);
  }

  async downloadReportEvidence(
    admin: AuthenticatedUser,
    reportId: string,
    index: number,
  ): Promise<ReportEvidenceFileContent> {
    if (
      !Number.isInteger(index) ||
      index < 0 ||
      index >= REPORT_EVIDENCE_MAX_FILES
    ) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'Chỉ số tệp chứng cứ không hợp lệ.',
        details: [
          {
            field: 'index',
            message: `index phải là số nguyên từ 0 đến ${REPORT_EVIDENCE_MAX_FILES - 1}.`,
          },
        ],
      });
    }

    const report = await this.adminReportsRepository.findReportById(reportId);
    if (!report) {
      throw new NotFoundException({
        code: 'REPORT_NOT_FOUND',
        message: 'Không tìm thấy báo cáo vi phạm.',
      });
    }

    const keys = Array.isArray(report.seller_evidence_keys)
      ? report.seller_evidence_keys
      : [];
    const storageKey = keys[index];
    if (!storageKey) {
      throw new NotFoundException({
        code: 'REPORT_EVIDENCE_NOT_FOUND',
        message: 'Không tìm thấy tệp chứng cứ trong báo cáo này.',
      });
    }

    const file = await this.evidenceStorage.readEvidence(
      reportId,
      storageKey,
      index,
    );
    if (!file) {
      throw new NotFoundException({
        code: 'REPORT_EVIDENCE_NOT_FOUND',
        message: 'Tệp chứng cứ không tồn tại hoặc không thể truy cập.',
      });
    }

    await this.adminReportsRepository.insertAuditLog({
      actorId: admin.id,
      action: 'VIEW_REPORT_EVIDENCE',
      targetId: reportId,
      details: {
        index,
        fileName: file.fileName,
        mimeType: file.mimeType,
        postId: report.post_id,
        sellerId: report.seller_id,
      },
    });

    return file;
  }

  async resolveReport(
    admin: AuthenticatedUser,
    reportId: string,
    body: ResolveAdminReportDto,
  ): Promise<AdminReportDetailDto> {
    const resolutionNote = body.resolutionNote.trim();
    if (!resolutionNote) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'Vui lòng nhập ghi chú xử lý báo cáo.',
      });
    }

    const earlyReviewReason = body.earlyReviewReason?.trim() || undefined;

    const updated = await this.postgresService.withTransaction(async (client) => {
      const report = await this.adminReportsRepository.findReportById(reportId, client, true);
      if (!report) {
        throw new NotFoundException({
          code: 'REPORT_NOT_FOUND',
          message: 'Không tìm thấy báo cáo vi phạm.',
        });
      }

      if (report.status === 'RESOLVED' || report.status === 'DISMISSED') {
        throw new ConflictException({
          code: 'REPORT_ALREADY_RESOLVED',
          message: 'Báo cáo này đã được xử lý trước đó.',
        });
      }

      const deadlineMs = new Date(report.response_deadline_at).getTime();
      const isBeforeDeadline = Number.isFinite(deadlineMs) && deadlineMs > Date.now();
      const isEarlyReview =
        report.status === 'SUBMITTED' ||
        (report.status === 'WAITING_SELLER_RESPONSE' && isBeforeDeadline);

      if (isEarlyReview && !earlyReviewReason) {
        throw new BadRequestException({
          code: 'EARLY_REVIEW_REASON_REQUIRED',
          message:
            'Báo cáo đang chờ người bán phản hồi và chưa hết hạn. Vui lòng cung cấp lý do xử lý sớm (earlyReviewReason).',
        });
      }

      const nextReport = await this.adminReportsRepository.resolveReport(
        {
          reportId,
          status: body.decision,
          resolvedBy: admin.id,
          resolutionNote,
          isEarlyReviewed: isEarlyReview,
        },
        client,
      );
      if (!nextReport) {
        throw new NotFoundException({
          code: 'REPORT_NOT_FOUND',
          message: 'Không tìm thấy báo cáo vi phạm.',
        });
      }

      const action =
        body.decision === 'RESOLVED'
          ? isEarlyReview
            ? 'ADMIN_EARLY_RESOLVE_REPORT'
            : 'ADMIN_RESOLVE_REPORT'
          : isEarlyReview
            ? 'ADMIN_EARLY_DISMISS_REPORT'
            : 'ADMIN_DISMISS_REPORT';

      await this.adminReportsRepository.insertAuditLog(
        {
          actorId: admin.id,
          action,
          targetId: reportId,
          details: {
            previousStatus: report.status,
            decision: body.decision,
            resolutionNote,
            isEarlyReviewed: isEarlyReview,
            ...(earlyReviewReason ? { earlyReviewReason } : {}),
            postId: report.post_id,
            buyerId: report.buyer_id,
            sellerId: report.seller_id,
          },
        },
        client,
      );

      const notifType = body.decision === 'RESOLVED' ? 'REPORT_RESOLVED' : 'REPORT_DISMISSED';
      const decisionLabel = body.decision === 'RESOLVED' ? 'đã được xử lý' : 'đã bị bác bỏ';

      const buyerNotif = await this.adminReportsRepository.insertNotification(
        {
          recipientId: report.buyer_id,
          type: notifType,
          title: 'Kết quả xử lý báo cáo vi phạm',
          content: `Báo cáo của bạn ${decisionLabel}. Ghi chú: ${resolutionNote}`,
          referenceId: reportId,
        },
        client,
      );

      let sellerNotif: Awaited<
        ReturnType<AdminReportsRepository['insertNotification']>
      > | null = null;
      if (report.seller_id !== report.buyer_id) {
        sellerNotif = await this.adminReportsRepository.insertNotification(
          {
            recipientId: report.seller_id,
            type: notifType,
            title: 'Kết quả xử lý báo cáo vi phạm',
            content: `Báo cáo liên quan đến tin đăng của bạn ${decisionLabel}. Ghi chú: ${resolutionNote}`,
            referenceId: reportId,
          },
          client,
        );
      }

      return { nextReport, buyerNotif, sellerNotif };
    });

    const result = this.toDetailDto(updated.nextReport);
    const resolvedIso = result.resolvedAt ?? new Date().toISOString();

    this.realtimeService?.emitReportUpdated(
      [updated.nextReport.buyer_id, updated.nextReport.seller_id],
      {
        reportId: updated.nextReport.id,
        status: updated.nextReport.status,
        updatedAt: resolvedIso,
      },
    );
    if (updated.buyerNotif?.id) {
      this.realtimeService?.emitNotificationCreated(updated.nextReport.buyer_id, {
        id: updated.buyerNotif.id,
        userId: updated.nextReport.buyer_id,
        title: updated.buyerNotif.title,
        content: updated.buyerNotif.content,
        type: updated.buyerNotif.type,
        referenceId: updated.buyerNotif.reference_id ?? updated.nextReport.id,
        createdAt: new Date(updated.buyerNotif.created_at).toISOString(),
        isRead: updated.buyerNotif.is_read ?? false,
      });
    }
    if (updated.sellerNotif?.id) {
      this.realtimeService?.emitNotificationCreated(updated.nextReport.seller_id, {
        id: updated.sellerNotif.id,
        userId: updated.nextReport.seller_id,
        title: updated.sellerNotif.title,
        content: updated.sellerNotif.content,
        type: updated.sellerNotif.type,
        referenceId: updated.sellerNotif.reference_id ?? updated.nextReport.id,
        createdAt: new Date(updated.sellerNotif.created_at).toISOString(),
        isRead: updated.sellerNotif.is_read ?? false,
      });
    }

    return result;
  }

  private toDto(row: AdminReportRow): AdminReportDto {
    const dto: AdminReportDto = {
      id: row.id,
      postId: row.post_id,
      buyerId: row.buyer_id,
      sellerId: row.seller_id,
      reasonCode: row.reason_code,
      description: row.description,
      status: row.status,
      responseDeadlineAt: new Date(row.response_deadline_at).toISOString(),
      sellerResponse: row.seller_response ?? null,
      createdAt: new Date(row.created_at).toISOString(),
      resolutionNote: row.resolution_note ?? null,
    };

    if (row.resolved_at) {
      dto.resolvedAt = new Date(row.resolved_at).toISOString();
    }

    return dto;
  }

  private toDetailDto(row: AdminReportRow): AdminReportDetailDto {
    return {
      ...this.toDto(row),
      sellerEvidences: this.evidenceStorage.extractEvidenceMetadata(
        row.id,
        row.seller_evidence_keys,
      ),
    };
  }
}

