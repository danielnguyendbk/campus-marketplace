import { Controller, Get, HttpCode, HttpStatus, Query, UseGuards } from '@nestjs/common';
import { ActiveAccountGuard } from '../../common/auth/active-account.guard';
import { JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { RolesGuard } from '../../common/auth/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { PaginatedResult } from '../../common/interfaces/api-response.interface';
import { AdminAuditLogsService } from './admin-audit-logs.service';
import { AdminAuditLogDto } from './admin-audit-logs.types';
import { ListAdminAuditLogsDto } from './dto/admin-audit-logs.dto';

@Controller('admin/audit-logs')
@UseGuards(JwtAuthGuard, ActiveAccountGuard, RolesGuard)
@Roles('ADMIN')
export class AdminAuditLogsController {
  constructor(private readonly adminAuditLogsService: AdminAuditLogsService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  listAuditLogs(@Query() query: ListAdminAuditLogsDto): Promise<PaginatedResult<AdminAuditLogDto>> {
    return this.adminAuditLogsService.listAuditLogs(query);
  }
}

