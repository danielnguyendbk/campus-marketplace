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
import { AdminReportsService } from './admin-reports.service';
import { AdminReportDto } from './admin-reports.types';
import { ListAdminReportsDto, ResolveAdminReportDto } from './dto/admin-reports.dto';

const reportUuidV4Pipe = new ParseUUIDPipe({
  version: '4',
  exceptionFactory: () =>
    new BadRequestException({
      code: 'VALIDATION_FAILED',
      message: 'Định dạng UUID báo cáo không hợp lệ.',
    }),
});

@Controller('admin/reports')
@UseGuards(JwtAuthGuard, ActiveAccountGuard, RolesGuard)
@Roles('ADMIN')
export class AdminReportsController {
  constructor(private readonly adminReportsService: AdminReportsService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  listReports(@Query() query: ListAdminReportsDto): Promise<PaginatedResult<AdminReportDto>> {
    return this.adminReportsService.listReports(query);
  }

  @Get(':reportId')
  @HttpCode(HttpStatus.OK)
  getReport(@Param('reportId', reportUuidV4Pipe) reportId: string): Promise<AdminReportDto> {
    return this.adminReportsService.getReportById(reportId);
  }

  @Patch(':reportId')
  @HttpCode(HttpStatus.OK)
  resolveReport(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('reportId', reportUuidV4Pipe) reportId: string,
    @Body() body: ResolveAdminReportDto,
  ): Promise<AdminReportDto> {
    return this.adminReportsService.resolveReport(admin, reportId, body);
  }
}

