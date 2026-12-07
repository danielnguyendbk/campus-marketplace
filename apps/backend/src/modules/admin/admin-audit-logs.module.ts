import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminAuditLogsController } from './admin-audit-logs.controller';
import { AdminAuditLogsService } from './admin-audit-logs.service';
import { AdminAuditLogsRepository } from './repositories/admin-audit-logs.repository';

@Module({
  imports: [AuthModule],
  controllers: [AdminAuditLogsController],
  providers: [AdminAuditLogsRepository, AdminAuditLogsService],
  exports: [AdminAuditLogsService],
})
export class AdminAuditLogsModule {}

