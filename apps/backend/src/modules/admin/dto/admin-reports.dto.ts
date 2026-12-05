import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, Min } from 'class-validator';
import { AdminReportDecisionValue, ReportStatus } from '../admin-reports.types';

const REPORT_STATUSES: ReportStatus[] = [
  'SUBMITTED',
  'WAITING_SELLER_RESPONSE',
  'UNDER_REVIEW',
  'RESOLVED',
  'DISMISSED',
  'NO_RESPONSE',
];

export class ListAdminReportsDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @IsOptional()
  @IsIn(REPORT_STATUSES)
  status?: ReportStatus;
}

export class ResolveAdminReportDto {
  @IsIn(['RESOLVED', 'DISMISSED'])
  decision!: AdminReportDecisionValue;

  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập ghi chú xử lý báo cáo.' })
  resolutionNote!: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  earlyReviewReason?: string;
}

