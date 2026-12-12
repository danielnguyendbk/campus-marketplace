import {
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { PoolClient } from 'pg';
import { AuthenticatedUser } from '../../common/auth/authenticated-user.interface';
import { PostgresService } from '../../database/postgres.service';
import { AdminUsersService } from './admin-users.service';
import { AdminUsersRepository } from './repositories/admin-users.repository';

describe('AdminUsersService (CMP-18)', () => {
  let repo: jest.Mocked<AdminUsersRepository>;
  let service: AdminUsersService;

  const admin: AuthenticatedUser = {
    id: 'admin-1',
    schoolEmail: 'admin@ptithcm.edu.vn',
    role: 'ADMIN',
    verificationStatus: 'APPROVED',
  };

  beforeEach(() => {
    repo = {
      listUsers: jest.fn(),
      findUserById: jest.fn(),
      updateUserStatus: jest.fn(),
      insertAuditLog: jest.fn(),
      insertNotification: jest.fn(),
    } as unknown as jest.Mocked<AdminUsersRepository>;

    const postgresMock = {
      withTransaction: jest
        .fn()
        .mockImplementation(async (cb: (client: PoolClient) => Promise<unknown>) =>
          cb({} as PoolClient),
        ),
    } as unknown as PostgresService;

    service = new AdminUsersService(postgresMock, repo);
  });

  it('lists users paginated and maps only allowed AdminUser fields', async () => {
    repo.listUsers.mockResolvedValueOnce({
      total: 1,
      items: [
        {
          id: 'u-1',
          school_email: 'sv01@ptithcm.edu.vn',
          display_name: 'SV 01',
          role: 'USER',
          verification_status: 'APPROVED',
          reputation_score: '5.0',
          no_response_count: 1,
        },
      ],
    });

    const page = await service.listUsers({ page: 1, limit: 20, status: 'APPROVED' });
    expect(page).toEqual({
      data: [
        {
          id: 'u-1',
          schoolEmail: 'sv01@ptithcm.edu.vn',
          displayName: 'SV 01',
          role: 'USER',
          verificationStatus: 'APPROVED',
          reputationScore: 5,
          noResponseCount: 1,
        },
      ],
      meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
    });
  });

  it('blocks admin from modifying own status', async () => {
    await expect(
      service.setUserStatus(admin, 'admin-1', {
        verificationStatus: 'SUSPENDED',
        reason: 'Self test',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects whitespace-only reason', async () => {
    await expect(
      service.setUserStatus(admin, 'u-1', {
        verificationStatus: 'SUSPENDED',
        reason: '   ',
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('throws 404 when target user does not exist', async () => {
    repo.findUserById.mockResolvedValueOnce(null);
    await expect(
      service.setUserStatus(admin, 'u-missing', {
        verificationStatus: 'SUSPENDED',
        reason: 'Not found',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects invalid state transition (e.g. APPROVED -> REJECTED)', async () => {
    repo.findUserById.mockResolvedValueOnce({
      id: 'u-1',
      school_email: 'sv01@ptithcm.edu.vn',
      display_name: 'SV 01',
      role: 'USER',
      verification_status: 'APPROVED',
      reputation_score: '5.0',
      no_response_count: 0,
    });

    await expect(
      service.setUserStatus(admin, 'u-1', {
        verificationStatus: 'REJECTED',
        reason: 'Invalid transition',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('suspends APPROVED user, records audit log and sends notification', async () => {
    repo.findUserById.mockResolvedValueOnce({
      id: 'u-1',
      school_email: 'sv01@ptithcm.edu.vn',
      display_name: 'SV 01',
      role: 'USER',
      verification_status: 'APPROVED',
      reputation_score: '4.9',
      no_response_count: 2,
    });
    repo.updateUserStatus.mockResolvedValueOnce({
      id: 'u-1',
      school_email: 'sv01@ptithcm.edu.vn',
      display_name: 'SV 01',
      role: 'USER',
      verification_status: 'SUSPENDED',
      reputation_score: '4.9',
      no_response_count: 2,
    });

    const updated = await service.setUserStatus(admin, 'u-1', {
      verificationStatus: 'SUSPENDED',
      reason: 'Gian lận giao dịch',
    });

    expect(updated.verificationStatus).toBe('SUSPENDED');
    expect(repo.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: 'admin-1',
        action: 'ADMIN_SUSPEND_USER',
        targetId: 'u-1',
      }),
      expect.anything(),
    );
    expect(repo.insertNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientId: 'u-1',
        type: 'ACCOUNT_STATUS_CHANGED',
      }),
      expect.anything(),
    );
  });

  it('PM-2 & PM-3: revokes active WS sessions on SUSPEND and emits DB notification ID on APPROVED', async () => {
    const realtimeMock = {
      emitNotificationCreated: jest.fn(),
      revokeUserSessions: jest.fn().mockResolvedValue(undefined),
    };
    const postgresMock = {
      withTransaction: jest
        .fn()
        .mockImplementation(async (cb: (client: PoolClient) => Promise<unknown>) =>
          cb({} as PoolClient),
        ),
    } as unknown as PostgresService;
    const serviceWithRealtime = new AdminUsersService(
      postgresMock,
      repo,
      realtimeMock as never,
    );

    repo.findUserById.mockResolvedValueOnce({
      id: 'u-1',
      school_email: 'sv01@ptithcm.edu.vn',
      display_name: 'SV 01',
      role: 'USER',
      verification_status: 'APPROVED',
      reputation_score: '5.0',
      no_response_count: 0,
    });
    repo.updateUserStatus.mockResolvedValueOnce({
      id: 'u-1',
      school_email: 'sv01@ptithcm.edu.vn',
      display_name: 'SV 01',
      role: 'USER',
      verification_status: 'SUSPENDED',
      reputation_score: '5.0',
      no_response_count: 0,
    });
    repo.insertNotification.mockResolvedValueOnce({
      id: 'notif-suspend-1',
      recipient_id: 'u-1',
      type: 'ACCOUNT_STATUS_CHANGED',
      title: 'Tài khoản bị tạm khóa',
      content: 'Tài khoản bị khóa',
      reference_id: 'u-1',
      is_read: false,
      created_at: new Date('2026-12-12T12:00:00.000Z'),
    });

    await serviceWithRealtime.setUserStatus(admin, 'u-1', {
      verificationStatus: 'SUSPENDED',
      reason: 'Gian lận',
    });

    expect(realtimeMock.revokeUserSessions).toHaveBeenCalledWith(
      'u-1',
      'ACCOUNT_SUSPENDED',
      'Tài khoản của bạn đã bị khóa.',
    );

    repo.findUserById.mockResolvedValueOnce({
      id: 'u-1',
      school_email: 'sv01@ptithcm.edu.vn',
      display_name: 'SV 01',
      role: 'USER',
      verification_status: 'SUSPENDED',
      reputation_score: '5.0',
      no_response_count: 0,
    });
    repo.updateUserStatus.mockResolvedValueOnce({
      id: 'u-1',
      school_email: 'sv01@ptithcm.edu.vn',
      display_name: 'SV 01',
      role: 'USER',
      verification_status: 'APPROVED',
      reputation_score: '5.0',
      no_response_count: 0,
    });
    repo.insertNotification.mockResolvedValueOnce({
      id: 'notif-approve-1',
      recipient_id: 'u-1',
      type: 'ACCOUNT_STATUS_CHANGED',
      title: 'Cập nhật trạng thái tài khoản',
      content: 'Mở khóa',
      reference_id: 'u-1',
      is_read: false,
      created_at: new Date('2026-12-12T12:05:00.000Z'),
    });

    await serviceWithRealtime.setUserStatus(admin, 'u-1', {
      verificationStatus: 'APPROVED',
      reason: 'Đã xử lý xong',
    });

    expect(realtimeMock.emitNotificationCreated).toHaveBeenCalledWith(
      'u-1',
      expect.objectContaining({
        id: 'notif-approve-1',
        referenceId: 'u-1',
        userId: 'u-1',
      }),
    );
  });
});

