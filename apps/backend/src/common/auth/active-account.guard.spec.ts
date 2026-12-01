import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { PostgresService } from '../../database/postgres.service';
import { ActiveAccountGuard } from './active-account.guard';
import { AuthenticatedRequest } from './jwt-auth.guard';

describe('ActiveAccountGuard', () => {
  const buildContext = (user?: AuthenticatedRequest['user']) => {
    const request = { user } as AuthenticatedRequest;
    const context = {
      switchToHttp: () => ({
        getRequest: () => request,
      }),
    } as unknown as ExecutionContext;
    return { context, request };
  };

  it('allows PENDING user and refreshes live status from DB', async () => {
    const queryMock = jest.fn().mockResolvedValueOnce({
      rows: [
        {
          id: 'u-1',
          school_email: 'sv01@ptithcm.edu.vn',
          display_name: 'SV 01',
          role: 'USER',
          verification_status: 'PENDING',
          reputation_score: '5.0',
          province: 'TP. Hồ Chí Minh',
        },
      ],
    });
    const guard = new ActiveAccountGuard({ query: queryMock } as unknown as PostgresService);
    const { context, request } = buildContext({
      id: 'u-1',
      schoolEmail: 'sv01@ptithcm.edu.vn',
      role: 'USER',
      verificationStatus: 'PENDING',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user?.verificationStatus).toBe('PENDING');
  });

  it('blocks SUSPENDED user even when JWT claims APPROVED', async () => {
    const queryMock = jest.fn().mockResolvedValueOnce({
      rows: [
        {
          id: 'u-1',
          school_email: 'sv01@ptithcm.edu.vn',
          display_name: 'SV 01',
          role: 'USER',
          verification_status: 'SUSPENDED',
          reputation_score: '4.8',
          province: null,
        },
      ],
    });
    const guard = new ActiveAccountGuard({ query: queryMock } as unknown as PostgresService);
    const { context } = buildContext({
      id: 'u-1',
      schoolEmail: 'sv01@ptithcm.edu.vn',
      role: 'USER',
      verificationStatus: 'APPROVED',
    });

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects deleted or missing user with 401 UNAUTHORIZED', async () => {
    const queryMock = jest.fn().mockResolvedValueOnce({ rows: [] });
    const guard = new ActiveAccountGuard({ query: queryMock } as unknown as PostgresService);
    const { context } = buildContext({
      id: 'u-missing',
      schoolEmail: 'missing@ptithcm.edu.vn',
      role: 'USER',
      verificationStatus: 'APPROVED',
    });

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

