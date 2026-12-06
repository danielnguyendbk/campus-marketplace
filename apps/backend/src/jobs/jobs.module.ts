import { Module } from '@nestjs/common';
import { ChatModule } from '../modules/chat/chat.module';
import { ReportsModule } from '../modules/reports/reports.module';
import { ReputationModule } from '../modules/reputation/reputation.module';
import { CleanupRetentionJob } from './cleanup-retention.job';
import { ReportDeadlineJob } from './report-deadline.job';
import { ReputationEvaluationJob } from './reputation-evaluation.job';

@Module({
  imports: [ChatModule, ReportsModule, ReputationModule],
  providers: [CleanupRetentionJob, ReportDeadlineJob, ReputationEvaluationJob],
  exports: [CleanupRetentionJob, ReportDeadlineJob, ReputationEvaluationJob],
})
export class JobsModule {}

