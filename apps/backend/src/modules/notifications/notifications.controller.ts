import {
  BadRequestException,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ActiveAccountGuard } from '../../common/auth/active-account.guard';
import { AuthenticatedUser } from '../../common/auth/authenticated-user.interface';
import { JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { PaginatedResult } from '../../common/interfaces/api-response.interface';
import { ListMyNotificationsDto } from './dto/list-notifications.dto';
import { NotificationsService } from './notifications.service';
import { NotificationDto } from './notifications.types';

const notificationUuidV4Pipe = new ParseUUIDPipe({
  version: '4',
  exceptionFactory: () =>
    new BadRequestException({
      code: 'VALIDATION_FAILED',
      message: 'Định dạng UUID thông báo không hợp lệ.',
    }),
});

@Controller('me/notifications')
@UseGuards(JwtAuthGuard, ActiveAccountGuard)
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  listMyNotifications(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListMyNotificationsDto,
  ): Promise<PaginatedResult<NotificationDto>> {
    return this.notificationsService.listMyNotifications(user, query);
  }

  @Patch(':id/read')
  @HttpCode(HttpStatus.OK)
  markAsRead(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', notificationUuidV4Pipe) notificationId: string,
  ): Promise<NotificationDto> {
    return this.notificationsService.markNotificationRead(user, notificationId);
  }
}

