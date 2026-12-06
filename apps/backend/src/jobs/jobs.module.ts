import { Module } from '@nestjs/common';
import { ChatModule } from '../modules/chat/chat.module';
import { ReportsModule } from '../modules/reports/reports.module';
import { CleanupRetentionJob } from './cleanup-retention.job';
import { ReportDeadlineJob } from './report-deadline.job';

@Module({
  imports: [ChatModule, ReportsModule],
  providers: [CleanupRetentionJob, ReportDeadlineJob],
  exports: [CleanupRetentionJob, ReportDeadlineJob],
})
export class JobsModule {}

