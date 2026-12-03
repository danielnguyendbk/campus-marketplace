import { ConflictException } from '@nestjs/common';
import { REPORT_STATUSES, ReportStatus } from '../reports.types';
import { ReportStateMachine } from './report-state-machine';

describe('ReportStateMachine', () => {
  it('transitions SUBMITTED -> WAITING_SELLER_RESPONSE as initial persisted status', () => {
    expect(
      ReportStateMachine.canTransition('SUBMITTED', 'WAITING_SELLER_RESPONSE'),
    ).toBe(true);
    expect(ReportStateMachine.getInitialPersistedStatus()).toBe(
      'WAITING_SELLER_RESPONSE',
    );
  });

  it('allows valid lifecycle transitions across all 6 states', () => {
    const validPairs: Array<[ReportStatus, ReportStatus]> = [
      ['SUBMITTED', 'WAITING_SELLER_RESPONSE'],
      ['SUBMITTED', 'UNDER_REVIEW'],
      ['WAITING_SELLER_RESPONSE', 'UNDER_REVIEW'],
      ['WAITING_SELLER_RESPONSE', 'NO_RESPONSE'],
      ['WAITING_SELLER_RESPONSE', 'RESOLVED'],
      ['WAITING_SELLER_RESPONSE', 'DISMISSED'],
      ['UNDER_REVIEW', 'RESOLVED'],
      ['UNDER_REVIEW', 'DISMISSED'],
      ['NO_RESPONSE', 'UNDER_REVIEW'],
      ['NO_RESPONSE', 'RESOLVED'],
      ['NO_RESPONSE', 'DISMISSED'],
    ];

    for (const [from, to] of validPairs) {
      expect(ReportStateMachine.canTransition(from, to)).toBe(true);
      expect(() => ReportStateMachine.assertTransition(from, to)).not.toThrow();
    }
  });

  it('blocks terminal and invalid backward transitions with ConflictException', () => {
    for (const target of REPORT_STATUSES) {
      expect(ReportStateMachine.canTransition('RESOLVED', target)).toBe(false);
      expect(ReportStateMachine.canTransition('DISMISSED', target)).toBe(false);
    }

    expect(
      ReportStateMachine.canTransition('UNDER_REVIEW', 'WAITING_SELLER_RESPONSE'),
    ).toBe(false);
    expect(() =>
      ReportStateMachine.assertTransition(
        'UNDER_REVIEW',
        'WAITING_SELLER_RESPONSE',
      ),
    ).toThrow(ConflictException);
  });

  it('distinguishes active statuses covered by uq_active_report_per_buyer', () => {
    expect(ReportStateMachine.isActiveStatus('SUBMITTED')).toBe(true);
    expect(ReportStateMachine.isActiveStatus('WAITING_SELLER_RESPONSE')).toBe(
      true,
    );
    expect(ReportStateMachine.isActiveStatus('UNDER_REVIEW')).toBe(true);

    expect(ReportStateMachine.isActiveStatus('NO_RESPONSE')).toBe(false);
    expect(ReportStateMachine.isActiveStatus('RESOLVED')).toBe(false);
    expect(ReportStateMachine.isActiveStatus('DISMISSED')).toBe(false);
  });

  it('only allows seller response when report status is WAITING_SELLER_RESPONSE', () => {
    expect(() =>
      ReportStateMachine.assertCanSellerRespond('WAITING_SELLER_RESPONSE'),
    ).not.toThrow();

    for (const status of [
      'SUBMITTED',
      'UNDER_REVIEW',
      'NO_RESPONSE',
      'RESOLVED',
      'DISMISSED',
    ] as const) {
      expect(() => ReportStateMachine.assertCanSellerRespond(status)).toThrow(
        ConflictException,
      );
    }
  });
});
