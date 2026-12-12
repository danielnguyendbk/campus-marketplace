import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { parseStrictNumber, trimString } from './post-dto.transforms';

/**
 * Request body for PATCH /api/v1/posts/:id (OpenAPI #/components/schemas/PatchPostBody).
 */
export class UpdatePostDto {
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'Tiêu đề bài đăng phải là chuỗi.' })
  @IsNotEmpty({ message: 'Tiêu đề bài đăng không được để trống.' })
  @MaxLength(255, { message: 'Tiêu đề bài đăng tối đa 255 ký tự.' })
  title?: string;

  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'Mô tả sản phẩm phải là chuỗi.' })
  @IsNotEmpty({ message: 'Mô tả sản phẩm không được để trống.' })
  description?: string;

  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'Danh mục sản phẩm phải là chuỗi.' })
  @IsNotEmpty({ message: 'Danh mục sản phẩm không được để trống.' })
  @MaxLength(100, { message: 'Mã danh mục tối đa 100 ký tự.' })
  categoryId?: string;

  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'Tỉnh/Thành phố phải là chuỗi.' })
  @IsNotEmpty({ message: 'Tỉnh/Thành phố không được để trống.' })
  @MaxLength(100, { message: 'Tỉnh/Thành phố tối đa 100 ký tự.' })
  province?: string;

  @IsOptional()
  @Transform(parseStrictNumber)
  @IsNumber(
    { allowNaN: false, allowInfinity: false },
    { message: 'Giá bán phải là một số hợp lệ.' },
  )
  @Min(0.01, { message: 'Giá bán phải lớn hơn 0.' })
  price?: number;

  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'Tình trạng sản phẩm phải là chuỗi.' })
  @IsNotEmpty({ message: 'Tình trạng sản phẩm không được để trống.' })
  @MaxLength(255, { message: 'Tình trạng sản phẩm tối đa 255 ký tự.' })
  condition?: string;

  @IsOptional()
  @IsBoolean({ message: 'allowPhoneReveal phải là giá trị boolean.' })
  allowPhoneReveal?: boolean;

  @IsOptional()
  @Transform(parseStrictNumber)
  @IsNumber(
    { allowNaN: false, allowInfinity: false },
    { message: 'Ngân sách tối thiểu (budgetMin) phải là một số hợp lệ.' },
  )
  @Min(0, {
    message: 'Ngân sách tối thiểu (budgetMin) phải lớn hơn hoặc bằng 0.',
  })
  budgetMin?: number;

  @IsOptional()
  @Transform(parseStrictNumber)
  @IsNumber(
    { allowNaN: false, allowInfinity: false },
    { message: 'Ngân sách tối đa (budgetMax) phải là một số hợp lệ.' },
  )
  @Min(0, {
    message: 'Ngân sách tối đa (budgetMax) phải lớn hơn hoặc bằng 0.',
  })
  budgetMax?: number;
}

