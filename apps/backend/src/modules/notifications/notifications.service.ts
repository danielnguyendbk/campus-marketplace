import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthenticatedUser } from '../../common/auth/authenticated-user.interface';
import { PaginatedResult } from '../../common/interfaces/api-response.interface';
import { ListMyNotificationsDto } from './dto/list-notifications.dto';
import { NotificationDto, NotificationRow } from './notifications.types';
import { NotificationsRepository } from './repositories/notifications.repository';

@Injectable()
export class NotificationsService {
  constructor(private readonly notificationsRepository: NotificationsRepository) {}

  async listMyNotifications(
    user: AuthenticatedUser,
    query: ListMyNotificationsDto,
  ): Promise<PaginatedResult<NotificationDto>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const { items, total } = await this.notificationsRepository.listByRecipient({
      recipientId: user.id,
      page,
      limit,
      isRead: query.isRead,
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

  async markNotificationRead(
    user: AuthenticatedUser,
    notificationId: string,
  ): Promise<NotificationDto> {
    const existing = await this.notificationsRepository.findById(notificationId);
    if (!existing) {
      throw new NotFoundException({
        code: 'NOTIFICATION_NOT_FOUND',
        message: 'Không tìm thấy thông báo.',
      });
    }

    if (existing.recipient_id !== user.id) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_RESOURCE',
        message: 'Bạn không có quyền truy cập thông báo này.',
      });
    }

    const updated = await this.notificationsRepository.markAsRead(notificationId, user.id);
    if (!updated) {
      throw new NotFoundException({
        code: 'NOTIFICATION_NOT_FOUND',
        message: 'Không tìm thấy thông báo.',
      });
    }

    return this.toDto(updated);
  }

  private toDto(row: NotificationRow): NotificationDto {
    const dto: NotificationDto = {
      id: row.id,
      type: row.type,
      title: row.title,
      content: row.content,
      referenceType: row.reference_type ?? null,
      isRead: Boolean(row.is_read),
      createdAt: new Date(row.created_at).toISOString(),
    };

    if (row.reference_id) {
      dto.referenceId = row.reference_id;
    }

    return dto;
  }
}

