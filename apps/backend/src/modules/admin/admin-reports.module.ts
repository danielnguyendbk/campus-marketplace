import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { AdminReportsController } from './admin-reports.controller';
import { AdminReportsService } from './admin-reports.service';
import { AdminReportsRepository } from './repositories/admin-reports.repository';

@Module({
  imports: [AuthModule, RealtimeModule],
  controllers: [AdminReportsController],
  providers: [AdminReportsRepository, AdminReportsService],
  exports: [AdminReportsService],
})
export class AdminReportsModule {}

