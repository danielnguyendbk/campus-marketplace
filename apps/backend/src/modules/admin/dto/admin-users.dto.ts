import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, Min } from 'class-validator';
import { VerificationStatus } from '../../auth/auth.types';

export class ListAdminUsersDto {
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
  @IsIn(['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'])
  status?: VerificationStatus;
}

export class SetAdminUserStatusDto {
  @IsIn(['APPROVED', 'REJECTED', 'SUSPENDED'])
  verificationStatus!: 'APPROVED' | 'REJECTED' | 'SUSPENDED';

  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập lý do thay đổi trạng thái tài khoản.' })
  reason!: string;
}

