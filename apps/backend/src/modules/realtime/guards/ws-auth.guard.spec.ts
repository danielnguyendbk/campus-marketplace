import { ExecutionContext } from '@nestjs/common';
import { WsException } from '@nestjs/websockets';
import { PostgresService } from '../../../database/postgres.service';
import { WsAuthGuard } from './ws-auth.guard';

describe('WsAuthGuard', () => {
  let guard: WsAuthGuard;
  let postgresMock: { query: jest.Mock };

  beforeEach(() => {
    postgresMock = {
      query: jest.fn(),
    };
    guard = new WsAuthGuard(postgresMock as unknown as PostgresService);
  });

  const createMockContext = (
    user?: unknown,
    options: { tokenExpiresAtMs?: number; rooms?: Set<string> } = {},
  ): {
    context: ExecutionContext;
    client: {
      id: string;
      rooms: Set<string>;
      data: { user?: unknown; tokenExpiresAtMs?: number };
      leave: jest.Mock;
      emit: jest.Mock;
      disconnect: jest.Mock;
    };
  } => {
    const client = {
      id: 'sock-1',
      rooms: options.rooms ?? new Set(['sock-1', 'user_user-1', 'conversation_c-1']),
      data: { user, tokenExpiresAtMs: options.tokenExpiresAtMs },
      leave: jest.fn().mockResolvedValue(undefined),
      emit: jest.fn(),
      disconnect: jest.fn(),
    };

    const context = {
      switchToWs: () => ({
        getClient: () => client,
        getData: () => ({}),
      }),
    } as unknown as ExecutionContext;

    return { context, client };
  };

  it('should allow APPROVED user when live DB status is APPROVED and token not expired', async () => {
    postgresMock.query.mockResolvedValueOnce({
      rows: [{ id: 'user-1', role: 'USER', verification_status: 'APPROVED' }],
    });
    const { context } = createMockContext(
      {
        id: 'user-1',
        role: 'USER',
        verificationStatus: 'APPROVED',
      },
      { tokenExpiresAtMs: Date.now() + 60_000 },
    );
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('should allow ADMIN user even if verificationStatus is PENDING when live DB confirms ADMIN', async () => {
    postgresMock.query.mockResolvedValueOnce({
      rows: [{ id: 'admin-1', role: 'ADMIN', verification_status: 'PENDING' }],
    });
    const { context } = createMockContext({
      id: 'admin-1',
      role: 'ADMIN',
      verificationStatus: 'PENDING',
    });
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('should throw UNAUTHORIZED if user is missing', async () => {
    const { context } = createMockContext(undefined);
    await expect(guard.canActivate(context)).rejects.toThrow(WsException);
    try {
      await guard.canActivate(context);
    } catch (err: unknown) {
      expect((err as WsException).getError()).toEqual({
        code: 'UNAUTHORIZED',
        message: 'Yêu cầu đăng nhập để thực hiện thao tác này.',
      });
    }
  });

  it('should revoke rooms, emit UNAUTHORIZED, and disconnect when JWT has expired', async () => {
    const { context, client } = createMockContext(
      {
        id: 'user-1',
        role: 'USER',
        verificationStatus: 'APPROVED',
      },
      { tokenExpiresAtMs: Date.now() - 1_000 },
    );

    await expect(guard.canActivate(context)).rejects.toMatchObject({
      error: { code: 'UNAUTHORIZED' },
    });
    expect(postgresMock.query).not.toHaveBeenCalled();
    expect(client.leave).toHaveBeenCalledWith('user_user-1');
    expect(client.leave).toHaveBeenCalledWith('conversation_c-1');
    expect(client.emit).toHaveBeenCalledWith('error', {
      code: 'UNAUTHORIZED',
      message: 'Phiên đăng nhập đã hết hạn.',
    });
    expect(client.disconnect).toHaveBeenCalledWith(true);
  });

  it('should revoke rooms and disconnect with ACCOUNT_SUSPENDED when live DB was suspended after handshake', async () => {
    postgresMock.query.mockResolvedValueOnce({
      rows: [{ id: 'user-1', role: 'USER', verification_status: 'SUSPENDED' }],
    });
    const { context, client } = createMockContext({
      id: 'user-1',
      role: 'USER',
      verificationStatus: 'APPROVED',
    });

    await expect(guard.canActivate(context)).rejects.toMatchObject({
      error: { code: 'ACCOUNT_SUSPENDED' },
    });
    expect(client.leave).toHaveBeenCalledWith('conversation_c-1');
    expect(client.emit).toHaveBeenCalledWith('error', {
      code: 'ACCOUNT_SUSPENDED',
      message: 'Tài khoản của bạn đã bị khóa.',
    });
    expect(client.disconnect).toHaveBeenCalledWith(true);
  });

  it('should revoke rooms and disconnect with UNAUTHORIZED when user is deleted/missing in DB', async () => {
    postgresMock.query.mockResolvedValueOnce({ rows: [] });
    const { context, client } = createMockContext({
      id: 'user-deleted',
      role: 'USER',
      verificationStatus: 'APPROVED',
    });

    await expect(guard.canActivate(context)).rejects.toMatchObject({
      error: { code: 'UNAUTHORIZED' },
    });
    expect(client.disconnect).toHaveBeenCalledWith(true);
  });

  it('should throw ACCOUNT_NOT_VERIFIED if live DB status is PENDING for non-ADMIN', async () => {
    postgresMock.query.mockResolvedValueOnce({
      rows: [{ id: 'user-pending', role: 'USER', verification_status: 'PENDING' }],
    });
    const { context, client } = createMockContext({
      id: 'user-pending',
      role: 'USER',
      verificationStatus: 'PENDING',
    });

    await expect(guard.canActivate(context)).rejects.toMatchObject({
      error: { code: 'ACCOUNT_NOT_VERIFIED' },
    });
    expect(client.disconnect).toHaveBeenCalledWith(true);
  });
});

