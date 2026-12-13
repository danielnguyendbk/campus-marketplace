import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  parseStrictOptionalInt,
  parseStrictOptionalNumber,
  trimOptionalString,
} from './post-dto.transforms';

/**
 * Query parameters for GET /api/v1/posts (OpenAPI #/paths/~1posts/get).
 */
export class SearchPostsQueryDto {
  @IsOptional()
  @Transform(parseStrictOptionalInt)
  @IsInt({ message: 'page phải là số nguyên.' })
  @Min(1, { message: 'page tối thiểu là 1.' })
  page?: number = 1;

  @IsOptional()
  @Transform(parseStrictOptionalInt)
  @IsInt({ message: 'limit phải là số nguyên.' })
  @Min(1, { message: 'limit tối thiểu là 1.' })
  @Max(100, { message: 'limit tối đa là 100.' })
  limit?: number = 20;

  @IsOptional()
  @Transform(trimOptionalString)
  @IsString({ message: 'Từ khóa tìm kiếm (q) phải là chuỗi.' })
  @MaxLength(255, { message: 'Từ khóa tìm kiếm tối đa 255 ký tự.' })
  q?: string;

  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(['SELL', 'BUY_REQUEST'], {
    message: 'Loại bài đăng (type) phải là SELL hoặc BUY_REQUEST.',
  })
  type?: 'SELL' | 'BUY_REQUEST';

  @IsOptional()
  @Transform(trimOptionalString)
  @IsString({ message: 'categoryId phải là chuỗi.' })
  @MaxLength(100, { message: 'categoryId tối đa 100 ký tự.' })
  categoryId?: string;

  @IsOptional()
  @Transform(parseStrictOptionalNumber)
  @IsNumber(
    { allowNaN: false, allowInfinity: false },
    { message: 'min phải là một số hợp lệ.' },
  )
  @Min(0, { message: 'min phải lớn hơn hoặc bằng 0.' })
  min?: number;

  @IsOptional()
  @Transform(parseStrictOptionalNumber)
  @IsNumber(
    { allowNaN: false, allowInfinity: false },
    { message: 'max phải là một số hợp lệ.' },
  )
  @Min(0, { message: 'max phải lớn hơn hoặc bằng 0.' })
  max?: number;

  @IsOptional()
  @Transform(trimOptionalString)
  @IsString({ message: 'province phải là chuỗi.' })
  @MaxLength(100, { message: 'province tối đa 100 ký tự.' })
  province?: string;
}

