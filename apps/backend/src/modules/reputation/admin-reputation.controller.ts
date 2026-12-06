import { Controller, Get, HttpCode, HttpStatus, Query, UseGuards } from '@nestjs/common';
import { ActiveAccountGuard } from '../../common/auth/active-account.guard';
import { JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { RolesGuard } from '../../common/auth/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { PaginatedResult } from '../../common/interfaces/api-response.interface';
import { ListReputationEventsDto } from './dto/list-reputation-events.dto';
import { ReputationService } from './reputation.service';
import { ReputationEventResponse } from './reputation.types';

/**
 * Admin read-only reputation audit API (`CMP-24`, `BE-02-T09`).
 * Clients can never create, update, or delete reputation events.
 */
@Controller('admin/reputation-events')
@UseGuards(JwtAuthGuard, ActiveAccountGuard, RolesGuard)
@Roles('ADMIN')
export class AdminReputationController {
  constructor(private readonly reputationService: ReputationService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  listReputationEvents(
    @Query() query: ListReputationEventsDto,
  ): Promise<PaginatedResult<ReputationEventResponse>> {
    return this.reputationService.listReputationEvents(query);
  }
}
