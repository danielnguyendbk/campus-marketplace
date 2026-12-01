import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { RateLimit } from '../../common/decorators/rate-limit.decorator';
import { ThrottleGuard } from '../../common/guards/throttle.guard';
import { AuthService } from './auth.service';
import { AuthSession, SimpleMessage, VerifyOtpResult } from './auth.types';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { RequestOtpDto } from './dto/request-otp.dto';
import { VerifyOtpDto } from './dto/verify-otp.dto';
import { OtpService } from './otp.service';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly otpService: OtpService,
    private readonly authService: AuthService,
  ) {}

  @Post('request-otp')
  @HttpCode(HttpStatus.OK)
  @UseGuards(ThrottleGuard)
  @RateLimit({
    limit: 3,
    windowSeconds: 600,
    code: 'OTP_RATE_LIMITED',
    message: 'Bạn đã yêu cầu mã OTP quá số lần cho phép từ địa chỉ này. Vui lòng thử lại sau 10 phút.',
    keyPrefix: 'auth:request-otp',
  })
  requestOtp(@Body() dto: RequestOtpDto): Promise<SimpleMessage> {
    return this.otpService.requestOtp(dto.email);
  }

  @Post('verify-otp')
  @HttpCode(HttpStatus.OK)
  verifyOtp(@Body() dto: VerifyOtpDto): Promise<VerifyOtpResult> {
    return this.otpService.verifyOtp(dto.email, dto.code);
  }

  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  register(@Body() dto: RegisterDto): Promise<AuthSession> {
    return this.authService.register(dto);
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @UseGuards(ThrottleGuard)
  @RateLimit({
    limit: 10,
    windowSeconds: 300,
    code: 'TOO_MANY_REQUESTS',
    message: 'Bạn đã đăng nhập quá số lần cho phép. Vui lòng thử lại sau 5 phút.',
    keyPrefix: 'auth:login',
  })
  login(@Body() dto: LoginDto): Promise<AuthSession> {
    return this.authService.login(dto.email, dto.password);
  }
}

