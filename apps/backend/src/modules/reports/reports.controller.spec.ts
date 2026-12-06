import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { AuthenticatedUser } from '../../common/auth/authenticated-user.interface';
import { JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { VerificationGuard } from '../../common/auth/verification.guard';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

describe('ReportsController', () => {
  const reportsServiceMock = {
    createReport: jest.fn(),
    getMyReports: jest.fn(),
    getReportById: jest.fn(),
    submitSellerResponse: jest.fn(),
  } as unknown as jest.Mocked<ReportsService>;

  const controller = new ReportsController(reportsServiceMock);

  const user: AuthenticatedUser = {
    id: 'user-1',
    schoolEmail: 'user1@ptithcm.edu.vn',
    role: 'USER',
    verificationStatus: 'APPROVED',
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('protects all 4 report endpoints with JwtAuthGuard and VerificationGuard', () => {
    expect(Reflect.getMetadata(PATH_METADATA, controller.createReport)).toBe(
      'reports',
    );
    expect(Reflect.getMetadata(PATH_METADATA, controller.getMyReports)).toBe(
      'me/reports',
    );
    expect(Reflect.getMetadata(PATH_METADATA, controller.getReportById)).toBe(
      'reports/:reportId',
    );
    expect(
      Reflect.getMetadata(PATH_METADATA, controller.submitSellerResponse),
    ).toBe('reports/:reportId/seller-response');

    for (const handler of [
      controller.createReport,
      controller.getMyReports,
      controller.getReportById,
      controller.submitSellerResponse,
    ]) {
      expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toEqual([
        JwtAuthGuard,
        VerificationGuard,
      ]);
    }
  });

  it('delegates createReport, getMyReports, getReportById, and submitSellerResponse to ReportsService', async () => {
    reportsServiceMock.createReport.mockResolvedValueOnce({
      id: 'report-1',
    } as never);
    await controller.createReport(user, {
      postId: 'post-1',
      reasonCode: 'OTHER',
      description: 'Test',
    });
    expect(reportsServiceMock.createReport).toHaveBeenCalledWith(user, {
      postId: 'post-1',
      reasonCode: 'OTHER',
      description: 'Test',
    });

    reportsServiceMock.getMyReports.mockResolvedValueOnce({
      data: [],
      meta: { page: 1, limit: 20, total: 0, totalPages: 0 },
    });
    await controller.getMyReports(user, { page: 1, limit: 20 });
    expect(reportsServiceMock.getMyReports).toHaveBeenCalledWith(user, {
      page: 1,
      limit: 20,
    });

    reportsServiceMock.getReportById.mockResolvedValueOnce({
      id: 'report-1',
    } as never);
    await controller.getReportById('report-1', user);
    expect(reportsServiceMock.getReportById).toHaveBeenCalledWith(
      'report-1',
      user,
    );

    reportsServiceMock.submitSellerResponse.mockResolvedValueOnce({
      id: 'report-1',
    } as never);
    await controller.submitSellerResponse(
      'report-1',
      user,
      { response: 'Giải trình' },
      [],
    );
    expect(reportsServiceMock.submitSellerResponse).toHaveBeenCalledWith(
      'report-1',
      user,
      { response: 'Giải trình' },
      [],
    );
  });
});
