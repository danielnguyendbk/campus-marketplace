import { ConflictException } from '@nestjs/common';
import { ACTIVE_REPORT_STATUSES, ReportStatus } from '../reports.types';

const ALLOWED_REPORT_TRANSITIONS: Record<ReportStatus, readonly ReportStatus[]> = {
  SUBMITTED: ['WAITING_SELLER_RESPONSE', 'UNDER_REVIEW'],
  WAITING_SELLER_RESPONSE: ['UNDER_REVIEW', 'NO_RESPONSE', 'RESOLVED', 'DISMISSED'],
  UNDER_REVIEW: ['RESOLVED', 'DISMISSED'],
  NO_RESPONSE: ['UNDER_REVIEW', 'RESOLVED', 'DISMISSED'],
  RESOLVED: [],
  DISMISSED: [],
};

/**
 * Enforces legal transitions in the 6-state violation report lifecycle.
 */
export class ReportStateMachine {
  static canTransition(from: ReportStatus, to: ReportStatus): boolean {
    return (ALLOWED_REPORT_TRANSITIONS[from] ?? []).includes(to);
  }

  static assertTransition(from: ReportStatus, to: ReportStatus): void {
    if (!this.canTransition(from, to)) {
      throw new ConflictException({
        code: 'INVALID_REPORT_STATUS',
        message: `Không thể chuyển trạng thái báo cáo từ ${from} sang ${to}.`,
      });
    }
  }

  static getInitialPersistedStatus(): ReportStatus {
    this.assertTransition('SUBMITTED', 'WAITING_SELLER_RESPONSE');
    return 'WAITING_SELLER_RESPONSE';
  }

  static isActiveStatus(status: ReportStatus): boolean {
    return ACTIVE_REPORT_STATUSES.includes(status);
  }

  static assertCanSellerRespond(currentStatus: ReportStatus): void {
    if (currentStatus !== 'WAITING_SELLER_RESPONSE') {
      throw new ConflictException({
        code: 'INVALID_REPORT_STATUS',
        message: 'Báo cáo hiện không ở trạng thái chờ người bán giải trình.',
      });
    }
  }
}
