import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminReputationController } from './admin-reputation.controller';
import { ReputationRepository } from './repositories/reputation.repository';
import { ReputationService } from './reputation.service';

@Module({
  imports: [AuthModule],
  controllers: [AdminReputationController],
  providers: [ReputationRepository, ReputationService],
  exports: [ReputationRepository, ReputationService],
})
export class ReputationModule {}
