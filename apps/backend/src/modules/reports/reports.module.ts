import { Module } from '@nestjs/common';
import { VerificationGuard } from '../../common/auth/verification.guard';
import { AuthModule } from '../auth/auth.module';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { ReportsRepository } from './repositories/reports.repository';
import { ReportEvidenceStorageService } from './services/report-evidence-storage.service';

@Module({
  imports: [AuthModule],
  controllers: [ReportsController],
  providers: [
    ReportsRepository,
    ReportsService,
    ReportEvidenceStorageService,
    VerificationGuard,
  ],
  exports: [ReportsRepository, ReportsService, ReportEvidenceStorageService],
})
export class ReportsModule {}
