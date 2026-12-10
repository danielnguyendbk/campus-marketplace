import {
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AuthenticatedUser } from '../../common/auth/authenticated-user.interface';
import { PaginatedResult } from '../../common/interfaces/api-response.interface';
import { PostgresService } from '../../database/postgres.service';
import { VerificationStatus } from '../auth/auth.types';
import { RealtimeService } from '../realtime/realtime.service';
import { AdminUserDto, AdminUserRow } from './admin-users.types';
import { ListAdminUsersDto, SetAdminUserStatusDto } from './dto/admin-users.dto';
import { AdminUsersRepository } from './repositories/admin-users.repository';

const ALLOWED_STATUS_TRANSITIONS: Record<VerificationStatus, VerificationStatus[]> = {
  PENDING: ['APPROVED', 'REJECTED', 'SUSPENDED'],
  REJECTED: ['APPROVED', 'SUSPENDED'],
  APPROVED: ['SUSPENDED'],
  SUSPENDED: ['APPROVED'],
};

@Injectable()
export class AdminUsersService {
  constructor(
    private readonly postgresService: PostgresService,
    private readonly adminUsersRepository: AdminUsersRepository,
    @Optional() private readonly realtimeService?: RealtimeService,
  ) {}

  async listUsers(query: ListAdminUsersDto): Promise<PaginatedResult<AdminUserDto>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const { items, total } = await this.adminUsersRepository.listUsers({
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

  async setUserStatus(
    admin: AuthenticatedUser,
    userId: string,
    body: SetAdminUserStatusDto,
  ): Promise<AdminUserDto> {
    if (userId === admin.id) {
      throw new ConflictException({
        code: 'SELF_MODIFICATION_FORBIDDEN',
        message: 'Quản trị viên không thể tự thay đổi trạng thái tài khoản của chính mình.',
      });
    }

    const reason = body.reason.trim();
    if (!reason) {
      throw new UnprocessableEntityException({
        code: 'REASON_REQUIRED',
        message: 'Vui lòng nhập lý do thay đổi trạng thái tài khoản.',
      });
    }

    const updated = await this.postgresService.withTransaction(async (client) => {
      const targetUser = await this.adminUsersRepository.findUserById(userId, client);
      if (!targetUser) {
        throw new NotFoundException({
          code: 'USER_NOT_FOUND',
          message: 'Không tìm thấy tài khoản người dùng.',
        });
      }

      const allowedNext = ALLOWED_STATUS_TRANSITIONS[targetUser.verification_status] ?? [];
      if (
        targetUser.verification_status === body.verificationStatus ||
        !allowedNext.includes(body.verificationStatus)
      ) {
        throw new ConflictException({
          code: 'INVALID_STATUS_TRANSITION',
          message: `Không thể chuyển trạng thái từ ${targetUser.verification_status} sang ${body.verificationStatus}.`,
        });
      }

      const nextUser = await this.adminUsersRepository.updateUserStatus(
        userId,
        body.verificationStatus,
        client,
      );
      if (!nextUser) {
        throw new NotFoundException({
          code: 'USER_NOT_FOUND',
          message: 'Không tìm thấy tài khoản người dùng.',
        });
      }

      const action =
        body.verificationStatus === 'SUSPENDED'
          ? 'ADMIN_SUSPEND_USER'
          : body.verificationStatus === 'APPROVED'
            ? 'ADMIN_APPROVE_OR_UNSUSPEND_USER'
            : 'ADMIN_REJECT_USER';

      await this.adminUsersRepository.insertAuditLog(
        {
          actorId: admin.id,
          action,
          targetId: userId,
          details: {
            previousStatus: targetUser.verification_status,
            newStatus: body.verificationStatus,
            reason,
          },
        },
        client,
      );

      await this.adminUsersRepository.insertNotification(
        {
          recipientId: userId,
          type: 'ACCOUNT_STATUS_CHANGED',
          title:
            body.verificationStatus === 'SUSPENDED'
              ? 'Tài khoản bị tạm khóa'
              : 'Cập nhật trạng thái tài khoản',
          content:
            body.verificationStatus === 'SUSPENDED'
              ? `Tài khoản của bạn đã bị tạm khóa. Lý do: ${reason}`
              : `Trạng thái tài khoản của bạn đã được cập nhật thành ${body.verificationStatus}. Lý do: ${reason}`,
          referenceId: userId,
        },
        client,
      );

      return nextUser;
    });

    const dto = this.toDto(updated);
    this.realtimeService?.emitNotificationCreated(userId, {
      id: userId,
      userId,
      title:
        body.verificationStatus === 'SUSPENDED'
          ? 'Tài khoản bị tạm khóa'
          : 'Cập nhật trạng thái tài khoản',
      content:
        body.verificationStatus === 'SUSPENDED'
          ? `Tài khoản của bạn đã bị tạm khóa. Lý do: ${reason}`
          : `Trạng thái tài khoản của bạn đã được cập nhật thành ${body.verificationStatus}. Lý do: ${reason}`,
      type: 'ACCOUNT_STATUS_CHANGED',
      createdAt: new Date().toISOString(),
      isRead: false,
    });

    return dto;
  }

  private toDto(row: AdminUserRow): AdminUserDto {
    return {
      id: row.id,
      schoolEmail: row.school_email,
      displayName: row.display_name,
      role: row.role,
      verificationStatus: row.verification_status,
      reputationScore: Number(row.reputation_score),
      noResponseCount: Number(row.no_response_count),
    };
  }
}

