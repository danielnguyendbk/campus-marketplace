import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { AuthenticatedUser } from '../../common/auth/authenticated-user.interface';
import { JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { VerificationGuard } from '../../common/auth/verification.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { PaginatedResult } from '../../common/interfaces/api-response.interface';
import { CreateReportDto } from './dto/create-report.dto';
import { ListMyReportsDto } from './dto/list-my-reports.dto';
import { SellerResponseDto } from './dto/seller-response.dto';
import { ReportsService } from './reports.service';
import { ReportDto } from './reports.types';

const reportIdUuidPipe = new ParseUUIDPipe({
  version: '4',
  exceptionFactory: () =>
    new BadRequestException({
      code: 'VALIDATION_FAILED',
      message: 'ID báo cáo không đúng định dạng UUID.',
      details: [{ field: 'reportId', message: 'reportId phải là UUID hợp lệ.' }],
    }),
});

@Controller()
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Post('reports')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(JwtAuthGuard, VerificationGuard)
  async createReport(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateReportDto,
  ): Promise<ReportDto> {
    return this.reportsService.createReport(user, dto);
  }

  @Get('me/reports')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, VerificationGuard)
  async getMyReports(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListMyReportsDto,
  ): Promise<PaginatedResult<ReportDto>> {
    return this.reportsService.getMyReports(user, query);
  }

  @Get('reports/:reportId')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, VerificationGuard)
  async getReportById(
    @Param('reportId', reportIdUuidPipe) reportId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ReportDto> {
    return this.reportsService.getReportById(reportId, user);
  }

  @Post('reports/:reportId/seller-response')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, VerificationGuard)
  @UseInterceptors(
    FilesInterceptor('evidences', 6, {
      storage: memoryStorage(),
      limits: { fileSize: 10 * 1024 * 1024 },
    }),
  )
  async submitSellerResponse(
    @Param('reportId', reportIdUuidPipe) reportId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SellerResponseDto,
    @UploadedFiles() files: Express.Multer.File[] = [],
  ): Promise<ReportDto> {
    return this.reportsService.submitSellerResponse(reportId, user, dto, files);
  }
}
