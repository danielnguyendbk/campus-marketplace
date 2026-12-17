import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import { ActiveAccountGuard } from '../../common/auth/active-account.guard';
import { AuthenticatedUser } from '../../common/auth/authenticated-user.interface';
import { JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { RolesGuard } from '../../common/auth/roles.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { PaginatedResult } from '../../common/interfaces/api-response.interface';
import { AdminReportsService } from './admin-reports.service';
import { AdminReportDetailDto, AdminReportDto } from './admin-reports.types';
import { ListAdminReportsDto, ResolveAdminReportDto } from './dto/admin-reports.dto';

const reportUuidV4Pipe = new ParseUUIDPipe({
  version: '4',
  exceptionFactory: () =>
    new BadRequestException({
      code: 'VALIDATION_FAILED',
      message: 'Định dạng UUID báo cáo không hợp lệ.',
    }),
});

const evidenceIndexPipe = new ParseIntPipe({
  exceptionFactory: () =>
    new BadRequestException({
      code: 'VALIDATION_FAILED',
      message: 'Chỉ số tệp chứng cứ phải là số nguyên hợp lệ.',
      details: [{ field: 'index', message: 'index phải là số nguyên từ 0 đến 4.' }],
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

  @Get(':reportId/evidences/:index')
  async downloadEvidence(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('reportId', reportUuidV4Pipe) reportId: string,
    @Param('index', evidenceIndexPipe) index: number,
    @Query('disposition') disposition: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.adminReportsService.downloadReportEvidence(
      admin,
      reportId,
      index,
    );
    const safeName = file.fileName.replace(/["\\\r\n;]/g, '_') || 'evidence.dat';
    const resolvedDisposition = disposition === 'inline' ? 'inline' : 'attachment';

    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `${resolvedDisposition}; filename="${safeName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.send(file.buffer);
  }

  @Get(':reportId')
  @HttpCode(HttpStatus.OK)
  getReport(@Param('reportId', reportUuidV4Pipe) reportId: string): Promise<AdminReportDetailDto> {
    return this.adminReportsService.getReportById(reportId);
  }

  @Patch(':reportId')
  @HttpCode(HttpStatus.OK)
  resolveReport(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('reportId', reportUuidV4Pipe) reportId: string,
    @Body() body: ResolveAdminReportDto,
  ): Promise<AdminReportDetailDto> {
    return this.adminReportsService.resolveReport(admin, reportId, body);
  }
}

