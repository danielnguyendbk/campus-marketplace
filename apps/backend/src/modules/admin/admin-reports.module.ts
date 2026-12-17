import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { ReportEvidenceStorageService } from '../reports/services/report-evidence-storage.service';
import { AdminReportsController } from './admin-reports.controller';
import { AdminReportsService } from './admin-reports.service';
import { AdminReportsRepository } from './repositories/admin-reports.repository';

@Module({
  imports: [AuthModule, RealtimeModule],
  controllers: [AdminReportsController],
  providers: [
    AdminReportsRepository,
    AdminReportsService,
    ReportEvidenceStorageService,
  ],
  exports: [AdminReportsService],
})
export class AdminReportsModule {}

