import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class SellerResponseDto {
  @IsString({ message: 'response phải là chuỗi ký tự.' })
  @IsNotEmpty({ message: 'Vui lòng nhập nội dung phản hồi giải trình.' })
  @MaxLength(10000, {
    message: 'Nội dung phản hồi không được vượt quá 10000 ký tự.',
  })
  response!: string;
}
