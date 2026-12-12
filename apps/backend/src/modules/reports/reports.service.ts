import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AuthenticatedUser } from '../../common/auth/authenticated-user.interface';
import { PaginatedResult } from '../../common/interfaces/api-response.interface';
import { PostgresService } from '../../database/postgres.service';
import { RealtimeService } from '../realtime/realtime.service';
import { CreateReportDto } from './dto/create-report.dto';
import { ListMyReportsDto } from './dto/list-my-reports.dto';
import { SellerResponseDto } from './dto/seller-response.dto';
import {
  ReportDto,
  ReportInteractionEvidence,
  ReportRow,
} from './reports.types';
import { ReportsRepository } from './repositories/reports.repository';
import { ReportEvidenceStorageService } from './services/report-evidence-storage.service';
import { ReportStateMachine } from './state/report-state-machine';

@Injectable()
export class ReportsService {
  constructor(
    private readonly postgresService: PostgresService,
    private readonly reportsRepository: ReportsRepository,
    private readonly evidenceStorage: ReportEvidenceStorageService,
    @Optional() private readonly realtimeService?: RealtimeService,
  ) {}

  /**
   * Creates a new violation report on a SELL post after verifying server-side
   * chat/phone-reveal interaction eligibility and active duplicate constraints.
   */
  async createReport(
    buyer: AuthenticatedUser,
    dto: CreateReportDto,
  ): Promise<ReportDto> {
    if (buyer.role === 'ADMIN') {
      throw new ForbiddenException({
        code: 'ADMIN_CANNOT_SUBMIT_REPORT',
        message: 'Quản trị viên không thể gửi báo cáo với tư cách người mua.',
      });
    }

    const description = dto.description.trim();
    if (!description) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'Nội dung báo cáo không được để trống.',
        details: [
          {
            field: 'description',
            message: 'Nội dung báo cáo không được để trống.',
          },
        ],
      });
    }

    const deadlineHours =
      await this.reportsRepository.getResponseDeadlineHours();

    const created = await this.postgresService.withTransaction(async (client) => {
      const post = await this.reportsRepository.findPostForReport(
        dto.postId,
        client,
      );
      if (!post) {
        throw new NotFoundException({
          code: 'POST_NOT_FOUND',
          message: 'Không tìm thấy bài đăng.',
        });
      }

      if (post.post_type !== 'SELL') {
        throw new UnprocessableEntityException({
          code: 'INVALID_POST_TYPE',
          message: 'Chức năng báo cáo chỉ áp dụng cho tin đăng bán (SELL).',
        });
      }

      if (post.owner_id === buyer.id) {
        throw new UnprocessableEntityException({
          code: 'SELF_REPORT_NOT_ALLOWED',
          message: 'Bạn không thể tự báo cáo bài đăng của chính mình.',
        });
      }

      const eligibility =
        await this.reportsRepository.checkInteractionEligibility(
          buyer.id,
          post.owner_id,
          post.id,
          client,
        );
      const isEligible =
        eligibility.has_valid_chat || eligibility.has_phone_reveal;

      if (post.status === 'HIDDEN' && !isEligible) {
        throw new NotFoundException({
          code: 'POST_NOT_FOUND',
          message: 'Không tìm thấy bài đăng.',
        });
      }

      if (!isEligible) {
        throw new UnprocessableEntityException({
          code: 'INTERACTION_REQUIRED',
          message:
            'Bạn chỉ có thể gửi báo cáo sau khi đã trao đổi tin nhắn hoặc xem số điện thoại của người bán.',
        });
      }

      const hasDuplicate =
        await this.reportsRepository.hasActiveReportForBuyerAndPost(
          buyer.id,
          post.id,
          client,
        );
      if (hasDuplicate) {
        throw new ConflictException({
          code: 'DUPLICATE_ACTIVE_REPORT',
          message: 'Bạn đang có một báo cáo chưa hoàn tất cho bài đăng này.',
        });
      }

      const initialStatus = ReportStateMachine.getInitialPersistedStatus();

      let inserted: ReportRow;
      try {
        inserted = await this.reportsRepository.insertReport(
          {
            buyerId: buyer.id,
            sellerId: post.owner_id,
            postId: post.id,
            reasonCode: dto.reasonCode,
            description,
            status: initialStatus,
            deadlineHours,
          },
          client,
        );
      } catch (error) {
        if (this.isUniqueConstraintViolation(error)) {
          throw new ConflictException({
            code: 'DUPLICATE_ACTIVE_REPORT',
            message: 'Bạn đang có một báo cáo chưa hoàn tất cho bài đăng này.',
          });
        }
        throw error;
      }

      const interactionEvidence: ReportInteractionEvidence =
        eligibility.has_valid_chat && eligibility.has_phone_reveal
          ? 'BOTH'
          : eligibility.has_valid_chat
            ? 'CHAT'
            : 'PHONE_REVEAL';

      const sellerNotif = await this.reportsRepository.insertNotification(
        {
          recipientId: post.owner_id,
          type: 'REPORT_CREATED',
          title: 'Báo cáo mới',
          content: `Bài đăng "${post.title}" vừa nhận một báo cáo vi phạm (${dto.reasonCode}). Vui lòng phản hồi giải trình trước thời hạn.`,
          referenceId: inserted.id,
        },
        client,
      );

      await this.reportsRepository.insertAuditLog(
        {
          actorId: buyer.id,
          action: 'REPORT_CREATED',
          targetId: inserted.id,
          details: {
            postId: post.id,
            sellerId: post.owner_id,
            reasonCode: dto.reasonCode,
            interactionEvidence,
            deadlineHours,
          },
        },
        client,
      );

      return { inserted, sellerNotif };
    });

    const result = this.toDto(created.inserted);
    const createdIso = result.createdAt;
    this.realtimeService?.emitReportUpdated(
      [created.inserted.buyer_id, created.inserted.seller_id],
      {
        reportId: created.inserted.id,
        status: created.inserted.status,
        updatedAt: createdIso,
      },
    );
    if (created.sellerNotif?.id) {
      this.realtimeService?.emitNotificationCreated(created.inserted.seller_id, {
        id: created.sellerNotif.id,
        userId: created.inserted.seller_id,
        title: created.sellerNotif.title,
        content: created.sellerNotif.content,
        type: created.sellerNotif.type,
        referenceId: created.sellerNotif.reference_id ?? created.inserted.id,
        createdAt: new Date(created.sellerNotif.created_at).toISOString(),
        isRead: created.sellerNotif.is_read ?? false,
      });
    }

    return result;
  }

  /**
   * Lists paginated reports submitted by the authenticated buyer.
   */
  async getMyReports(
    user: AuthenticatedUser,
    query: ListMyReportsDto,
  ): Promise<PaginatedResult<ReportDto>> {
    if (user.role === 'ADMIN') {
      throw new ForbiddenException({
        code: 'FORBIDDEN_RESOURCE',
        message: 'Quản trị viên vui lòng sử dụng API quản trị báo cáo.',
      });
    }

    const page =
      Number.isInteger(query.page) && (query.page as number) >= 1
        ? (query.page as number)
        : 1;
    const limit =
      Number.isInteger(query.limit) && (query.limit as number) >= 1
        ? Math.min(query.limit as number, 100)
        : 20;

    const { rows, total } = await this.reportsRepository.findMyReportsPaginated(
      user.id,
      page,
      limit,
    );

    return {
      data: rows.map((row) => this.toDto(row)),
      meta: {
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    };
  }

  /**
   * Retrieves report detail for either the reporting buyer or the reported seller.
   */
  async getReportById(
    reportId: string,
    user: AuthenticatedUser,
  ): Promise<ReportDto> {
    const report = await this.reportsRepository.findReportById(reportId);
    if (!report) {
      throw new NotFoundException({
        code: 'REPORT_NOT_FOUND',
        message: 'Không tìm thấy báo cáo.',
      });
    }

    if (user.id !== report.buyer_id && user.id !== report.seller_id) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_RESOURCE',
        message: 'Bạn không có quyền xem báo cáo này.',
      });
    }

    return this.toDto(report);
  }

  /**
   * Submits a seller explanation (optionally with evidence files) before
   * `response_deadline_at`, transitioning `WAITING_SELLER_RESPONSE` -> `UNDER_REVIEW`.
   */
  async submitSellerResponse(
    reportId: string,
    seller: AuthenticatedUser,
    dto: SellerResponseDto,
    files: Express.Multer.File[] = [],
  ): Promise<ReportDto> {
    if (seller.role === 'ADMIN') {
      throw new ForbiddenException({
        code: 'FORBIDDEN_RESOURCE',
        message: 'Chỉ người bán bị báo cáo mới được gửi giải trình.',
      });
    }

    const trimmed = dto.response.trim();
    if (!trimmed) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'Nội dung phản hồi không được để trống.',
        details: [
          {
            field: 'response',
            message: 'Nội dung phản hồi không được để trống.',
          },
        ],
      });
    }

    this.evidenceStorage.validateFiles(files);

    // Pre-check ownership, status, and deadline before storing any evidence files.
    const precheck = await this.reportsRepository.findReportById(reportId);
    if (!precheck) {
      throw new NotFoundException({
        code: 'REPORT_NOT_FOUND',
        message: 'Không tìm thấy báo cáo.',
      });
    }
    if (precheck.seller_id !== seller.id) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_RESOURCE',
        message: 'Chỉ người bán bị báo cáo mới được gửi giải trình.',
      });
    }
    ReportStateMachine.assertCanSellerRespond(precheck.status);
    if (Date.now() > new Date(precheck.response_deadline_at).getTime()) {
      throw new UnprocessableEntityException({
        code: 'SELLER_RESPONSE_DEADLINE_EXCEEDED',
        message: 'Đã quá thời hạn giải trình cho báo cáo này.',
      });
    }

    const evidenceKeys = await this.evidenceStorage.saveEvidences(
      reportId,
      files,
    );

    try {
      const { nextReport, adminNotifs } = await this.postgresService.withTransaction(
        async (client) => {
          const report = await this.reportsRepository.findReportById(
            reportId,
            client,
          );
          if (!report) {
            throw new NotFoundException({
              code: 'REPORT_NOT_FOUND',
              message: 'Không tìm thấy báo cáo.',
            });
          }

          if (report.seller_id !== seller.id) {
            throw new ForbiddenException({
              code: 'FORBIDDEN_RESOURCE',
              message: 'Chỉ người bán bị báo cáo mới được gửi giải trình.',
            });
          }

          ReportStateMachine.assertCanSellerRespond(report.status);

          const deadlineMs = new Date(report.response_deadline_at).getTime();
          if (Date.now() > deadlineMs) {
            throw new UnprocessableEntityException({
              code: 'SELLER_RESPONSE_DEADLINE_EXCEEDED',
              message: 'Đã quá thời hạn giải trình cho báo cáo này.',
            });
          }

          const updatedReport = await this.reportsRepository.submitSellerResponse(
            reportId,
            trimmed,
            evidenceKeys,
            client,
          );
          if (!updatedReport) {
            const latest = await this.reportsRepository.findReportById(
              reportId,
              client,
            );
            if (latest && latest.status === 'WAITING_SELLER_RESPONSE') {
              throw new UnprocessableEntityException({
                code: 'SELLER_RESPONSE_DEADLINE_EXCEEDED',
                message: 'Đã quá thời hạn giải trình cho báo cáo này.',
              });
            }
            throw new ConflictException({
              code: 'INVALID_REPORT_STATUS',
              message:
                'Báo cáo hiện không ở trạng thái chờ người bán giải trình.',
            });
          }

          const activeAdminIds =
            await this.reportsRepository.findActiveAdminIds(client);
          const createdAdminNotifs = [];
          for (const adminId of activeAdminIds) {
            const adminNotif = await this.reportsRepository.insertNotification(
              {
                recipientId: adminId,
                type: 'REPORT_SELLER_RESPONDED',
                title: 'Người bán đã phản hồi báo cáo',
                content: `Người bán đã gửi giải trình cho báo cáo ${updatedReport.id}. Báo cáo đã chuyển sang trạng thái chờ Admin xem xét.`,
                referenceId: updatedReport.id,
              },
              client,
            );
            if (adminNotif?.id) {
              createdAdminNotifs.push(adminNotif);
            }
          }

          await this.reportsRepository.insertAuditLog(
            {
              actorId: seller.id,
              action: 'REPORT_SELLER_RESPONDED',
              targetId: updatedReport.id,
              details: {
                postId: updatedReport.post_id,
                buyerId: updatedReport.buyer_id,
                evidenceCount: evidenceKeys.length,
              },
            },
            client,
          );

          return { nextReport: updatedReport, adminNotifs: createdAdminNotifs };
        },
      );

      const nowIso = new Date().toISOString();
      this.realtimeService?.emitReportUpdated([nextReport.buyer_id, nextReport.seller_id], {
        reportId: nextReport.id,
        status: nextReport.status,
        updatedAt: nowIso,
      });
      for (const notif of adminNotifs) {
        this.realtimeService?.emitNotificationCreated(notif.recipient_id, {
          id: notif.id,
          userId: notif.recipient_id,
          title: notif.title,
          content: notif.content,
          type: notif.type,
          referenceId: notif.reference_id ?? nextReport.id,
          createdAt: new Date(notif.created_at).toISOString(),
          isRead: notif.is_read ?? false,
        });
      }

      return this.toDto(nextReport);
    } catch (error) {
      await Promise.all(
        evidenceKeys.map((key) => this.evidenceStorage.deleteEvidence(key)),
      );
      throw error;
    }
  }

  private toDto(row: ReportRow): ReportDto {
    const dto: ReportDto = {
      id: row.id,
      postId: row.post_id,
      buyerId: row.buyer_id,
      sellerId: row.seller_id,
      reasonCode: row.reason_code,
      description: row.description,
      status: row.status,
      responseDeadlineAt: this.toIsoString(row.response_deadline_at),
      createdAt: this.toIsoString(row.created_at),
    };

    if (row.seller_response !== null) {
      dto.sellerResponse = row.seller_response;
    }

    if (row.resolved_at !== null) {
      dto.resolvedAt = this.toIsoString(row.resolved_at);
    }

    if (row.resolution_note !== null) {
      dto.resolutionNote = row.resolution_note;
    }

    return dto;
  }

  private toIsoString(value: Date | string): string {
    return value instanceof Date
      ? value.toISOString()
      : new Date(value).toISOString();
  }

  private isUniqueConstraintViolation(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: unknown }).code === '23505'
    );
  }
}
