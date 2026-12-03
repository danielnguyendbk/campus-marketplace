import { IsEnum, IsNotEmpty, IsString, IsUUID, MaxLength } from 'class-validator';
import { REPORT_REASON_CODES, ReportReasonCode } from '../reports.types';

export class CreateReportDto {
  @IsUUID('4', { message: 'postId phải là UUID v4 hợp lệ.' })
  postId!: string;

  @IsEnum(REPORT_REASON_CODES, {
    message:
      'reasonCode phải là một trong: STALE_SOLD_POST, MISLEADING_INFO, INAPPROPRIATE_CONTENT, OTHER.',
  })
  reasonCode!: ReportReasonCode;

  @IsString({ message: 'description phải là chuỗi ký tự.' })
  @IsNotEmpty({ message: 'Vui lòng nhập nội dung báo cáo.' })
  @MaxLength(5000, { message: 'Nội dung báo cáo không được vượt quá 5000 ký tự.' })
  description!: string;
}
