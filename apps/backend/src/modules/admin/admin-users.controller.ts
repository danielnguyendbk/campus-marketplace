import {
  BadRequestException,
  Body,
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
import { RolesGuard } from '../../common/auth/roles.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { PaginatedResult } from '../../common/interfaces/api-response.interface';
import { AdminUsersService } from './admin-users.service';
import { AdminUserDto } from './admin-users.types';
import { ListAdminUsersDto, SetAdminUserStatusDto } from './dto/admin-users.dto';

const uuidV4Pipe = new ParseUUIDPipe({
  version: '4',
  exceptionFactory: () =>
    new BadRequestException({
      code: 'VALIDATION_FAILED',
      message: 'Định dạng UUID người dùng không hợp lệ.',
    }),
});

@Controller('admin/users')
@UseGuards(JwtAuthGuard, ActiveAccountGuard, RolesGuard)
@Roles('ADMIN')
export class AdminUsersController {
  constructor(private readonly adminUsersService: AdminUsersService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  listUsers(@Query() query: ListAdminUsersDto): Promise<PaginatedResult<AdminUserDto>> {
    return this.adminUsersService.listUsers(query);
  }

  @Patch(':userId/status')
  @HttpCode(HttpStatus.OK)
  setUserStatus(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('userId', uuidV4Pipe) userId: string,
    @Body() body: SetAdminUserStatusDto,
  ): Promise<AdminUserDto> {
    return this.adminUsersService.setUserStatus(admin, userId, body);
  }
}

