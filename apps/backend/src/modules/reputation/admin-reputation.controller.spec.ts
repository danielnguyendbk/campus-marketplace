import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ActiveAccountGuard } from '../../common/auth/active-account.guard';
import { JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { RolesGuard } from '../../common/auth/roles.guard';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { AdminReputationController } from './admin-reputation.controller';
import { ReputationService } from './reputation.service';

describe('AdminReputationController', () => {
  const reputationServiceMock = {
    listReputationEvents: jest.fn(),
  } as unknown as jest.Mocked<ReputationService>;

  const controller = new AdminReputationController(reputationServiceMock);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('exposes only the ADMIN read-only reputation events route', () => {
    expect(
      Reflect.getMetadata(PATH_METADATA, AdminReputationController),
    ).toBe('admin/reputation-events');
    expect(
      Reflect.getMetadata(PATH_METADATA, controller.listReputationEvents),
    ).toBe('/');
    expect(Reflect.getMetadata(ROLES_KEY, AdminReputationController)).toEqual([
      'ADMIN',
    ]);
    expect(
      Reflect.getMetadata(GUARDS_METADATA, AdminReputationController),
    ).toEqual([JwtAuthGuard, ActiveAccountGuard, RolesGuard]);

    const handlers = Object.getOwnPropertyNames(
      AdminReputationController.prototype,
    ).filter((name) => name !== 'constructor');
    expect(handlers).toEqual(['listReputationEvents']);
  });

  it('delegates the query DTO to ReputationService.listReputationEvents', async () => {
    const page = {
      data: [],
      meta: { page: 1, limit: 20, total: 0, totalPages: 0 },
    };
    reputationServiceMock.listReputationEvents.mockResolvedValueOnce(page);

    await expect(
      controller.listReputationEvents({ page: 1, limit: 20 }),
    ).resolves.toEqual(page);
    expect(reputationServiceMock.listReputationEvents).toHaveBeenCalledWith({
      page: 1,
      limit: 20,
    });
  });
});
