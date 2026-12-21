import { IsOptional, IsUUID } from 'class-validator';

export class MarkPostSoldDto {
  @IsOptional()
  @IsUUID('4', { message: 'buyerId phải là UUID hợp lệ.' })
  buyerId?: string | null;
}
