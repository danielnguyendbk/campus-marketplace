import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { AdminUsersController } from './admin-users.controller';
import { AdminUsersService } from './admin-users.service';
import { AdminUsersRepository } from './repositories/admin-users.repository';

@Module({
  imports: [AuthModule, RealtimeModule],
  controllers: [AdminUsersController],
  providers: [AdminUsersRepository, AdminUsersService],
  exports: [AdminUsersService],
})
export class AdminUsersModule {}

