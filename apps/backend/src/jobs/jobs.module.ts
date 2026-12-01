import { Module } from '@nestjs/common';
import { ChatModule } from '../modules/chat/chat.module';
import { CleanupRetentionJob } from './cleanup-retention.job';

@Module({
  imports: [ChatModule],
  providers: [CleanupRetentionJob],
  exports: [CleanupRetentionJob],
})
export class JobsModule {}

