import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AuthenticatedUser } from '../../common/auth/authenticated-user.interface';
import { PostLifecycleService } from './post-lifecycle.service';
import { PostsService } from './posts.service';
import { PostRepository } from './repositories/post.repository';

describe('PostLifecycleService', () => {
  let service: PostLifecycleService;
  let mockPostRepository: {
    findPostDetailById: jest.Mock;
    updatePostStatus: jest.Mock;
    insertStatusAuditLog: jest.Mock;
    findBuyerCandidates: jest.Mock;
  };
  let mockPostsService: {
    mapPostDetailRow: jest.Mock;
  };

  const ownerUser: AuthenticatedUser = {
    id: 'user-owner',
    schoolEmail: 'owner@ptithcm.edu.vn',
    role: 'USER',
    verificationStatus: 'APPROVED',
  };

  const adminUser: AuthenticatedUser = {
    id: 'user-admin',
    schoolEmail: 'admin@ptithcm.edu.vn',
    role: 'ADMIN',
    verificationStatus: 'APPROVED',
  };

  const strangerUser: AuthenticatedUser = {
    id: 'user-stranger',
    schoolEmail: 'stranger@ptithcm.edu.vn',
    role: 'USER',
    verificationStatus: 'APPROVED',
  };

  const mockActiveSellPostDetail = {
    post: {
      id: 'post-1',
      owner_id: 'user-owner',
      post_type: 'SELL',
      title: 'Giáo trình Giải tích 1',
      description: 'Sách mới 99%',
      category_id: 'TEXTBOOK',
      province: 'Hồ Chí Minh',
      status: 'ACTIVE',
      close_reason: null,
      ended_at: null,
      created_at: new Date('2026-11-01T08:00:00Z'),
      updated_at: new Date('2026-11-01T08:00:00Z'),
      owner_display_name: 'Owner',
      owner_verification_status: 'APPROVED',
      owner_reputation_score: 5.0,
      owner_province: 'Hồ Chí Minh',
      price: 50000,
      condition: 'LIKE_NEW',
      allow_phone_reveal: true,
      budget_min: null,
      budget_max: null,
    },
    images: [],
  };

  const candidateRow = (
    userId: string,
    flags: { has_chat?: boolean; has_phone_reveal?: boolean },
  ) => ({
    user_id: userId,
    display_name: `Buyer ${userId}`,
    has_chat: Boolean(flags.has_chat),
    has_phone_reveal: Boolean(flags.has_phone_reveal),
    last_interaction_at: new Date('2026-11-02T08:00:00Z'),
  });

  beforeEach(async () => {
    mockPostRepository = {
      findPostDetailById: jest.fn(),
      updatePostStatus: jest.fn(),
      insertStatusAuditLog: jest.fn(),
      findBuyerCandidates: jest.fn().mockResolvedValue([]),
    };

    mockPostsService = {
      mapPostDetailRow: jest.fn().mockImplementation((post) => ({
        id: post.id,
        status: post.status,
        closeReason: post.close_reason,
        endedAt: post.ended_at ? new Date(post.ended_at).toISOString() : undefined,
      })),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PostLifecycleService,
        { provide: PostRepository, useValue: mockPostRepository },
        { provide: PostsService, useValue: mockPostsService },
      ],
    }).compile();

    service = module.get<PostLifecycleService>(PostLifecycleService);
  });

  describe('hidePost', () => {
    it('successfully hides an ACTIVE post for the owner', async () => {
      mockPostRepository.findPostDetailById
        .mockResolvedValueOnce(mockActiveSellPostDetail)
        .mockResolvedValueOnce({
          ...mockActiveSellPostDetail,
          post: { ...mockActiveSellPostDetail.post, status: 'HIDDEN' },
        });
      mockPostRepository.updatePostStatus.mockResolvedValueOnce({});

      const result = await service.hidePost('post-1', ownerUser);

      expect(mockPostRepository.updatePostStatus).toHaveBeenCalledWith('post-1', 'HIDDEN');
      expect(mockPostRepository.insertStatusAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'user-owner',
          action: 'POST_HIDE',
          postId: 'post-1',
          details: expect.objectContaining({ previousStatus: 'ACTIVE', newStatus: 'HIDDEN' }),
        }),
        undefined,
      );
      expect(result.status).toBe('HIDDEN');
    });

    it('successfully hides an ACTIVE post for an ADMIN', async () => {
      mockPostRepository.findPostDetailById
        .mockResolvedValueOnce(mockActiveSellPostDetail)
        .mockResolvedValueOnce({
          ...mockActiveSellPostDetail,
          post: { ...mockActiveSellPostDetail.post, status: 'HIDDEN' },
        });

      const result = await service.hidePost('post-1', adminUser);
      expect(result.status).toBe('HIDDEN');
    });

    it('successfully activates a HIDDEN BUY_REQUEST post for the owner (CMP-42)', async () => {
      const hiddenBuyRequest = {
        ...mockActiveSellPostDetail,
        post: {
          ...mockActiveSellPostDetail.post,
          id: 'post-buy-1',
          post_type: 'BUY_REQUEST',
          status: 'HIDDEN',
        },
      };
      mockPostRepository.findPostDetailById
        .mockResolvedValueOnce(hiddenBuyRequest)
        .mockResolvedValueOnce({
          ...hiddenBuyRequest,
          post: { ...hiddenBuyRequest.post, status: 'ACTIVE' },
        });
      mockPostRepository.updatePostStatus.mockResolvedValueOnce({});

      const result = await service.activatePost('post-buy-1', ownerUser);

      expect(mockPostRepository.updatePostStatus).toHaveBeenCalledWith('post-buy-1', 'ACTIVE');
      expect(mockPostRepository.insertStatusAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'user-owner',
          action: 'POST_ACTIVATE',
          postId: 'post-buy-1',
          details: expect.objectContaining({
            previousStatus: 'HIDDEN',
            newStatus: 'ACTIVE',
            postType: 'BUY_REQUEST',
          }),
        }),
        undefined,
      );
      expect(result.status).toBe('ACTIVE');
    });

    it('throws NotFoundException when post does not exist', async () => {
      mockPostRepository.findPostDetailById.mockResolvedValueOnce(null);

      await expect(service.hidePost('non-existent', ownerUser)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws ForbiddenException when caller is not the owner or admin', async () => {
      mockPostRepository.findPostDetailById.mockResolvedValueOnce(mockActiveSellPostDetail);

      await expect(service.hidePost('post-1', strangerUser)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('throws ConflictException when post is already HIDDEN', async () => {
      mockPostRepository.findPostDetailById.mockResolvedValueOnce({
        ...mockActiveSellPostDetail,
        post: { ...mockActiveSellPostDetail.post, status: 'HIDDEN' },
      });

      await expect(service.hidePost('post-1', ownerUser)).rejects.toThrow(ConflictException);
    });

    it('throws ConflictException when post is SOLD or CLOSED', async () => {
      mockPostRepository.findPostDetailById.mockResolvedValueOnce({
        ...mockActiveSellPostDetail,
        post: { ...mockActiveSellPostDetail.post, status: 'SOLD' },
      });

      await expect(service.hidePost('post-1', ownerUser)).rejects.toThrow(ConflictException);
    });
  });

  describe('activatePost', () => {
    it('successfully activates a HIDDEN post for the owner', async () => {
      mockPostRepository.findPostDetailById
        .mockResolvedValueOnce({
          ...mockActiveSellPostDetail,
          post: { ...mockActiveSellPostDetail.post, status: 'HIDDEN' },
        })
        .mockResolvedValueOnce(mockActiveSellPostDetail);
      mockPostRepository.updatePostStatus.mockResolvedValueOnce({});

      const result = await service.activatePost('post-1', ownerUser);

      expect(mockPostRepository.updatePostStatus).toHaveBeenCalledWith('post-1', 'ACTIVE');
      expect(mockPostRepository.insertStatusAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'user-owner',
          action: 'POST_ACTIVATE',
          postId: 'post-1',
          details: expect.objectContaining({ previousStatus: 'HIDDEN', newStatus: 'ACTIVE' }),
        }),
        undefined,
      );
      expect(result.status).toBe('ACTIVE');
    });

    it('successfully activates a HIDDEN BUY_REQUEST post for the owner (CMP-42)', async () => {
      const hiddenBuyRequest = {
        ...mockActiveSellPostDetail,
        post: {
          ...mockActiveSellPostDetail.post,
          id: 'post-buy-1',
          post_type: 'BUY_REQUEST',
          status: 'HIDDEN',
        },
      };
      mockPostRepository.findPostDetailById
        .mockResolvedValueOnce(hiddenBuyRequest)
        .mockResolvedValueOnce({
          ...hiddenBuyRequest,
          post: { ...hiddenBuyRequest.post, status: 'ACTIVE' },
        });
      mockPostRepository.updatePostStatus.mockResolvedValueOnce({});

      const result = await service.activatePost('post-buy-1', ownerUser);

      expect(mockPostRepository.updatePostStatus).toHaveBeenCalledWith('post-buy-1', 'ACTIVE');
      expect(mockPostRepository.insertStatusAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'user-owner',
          action: 'POST_ACTIVATE',
          postId: 'post-buy-1',
          details: expect.objectContaining({
            previousStatus: 'HIDDEN',
            newStatus: 'ACTIVE',
            postType: 'BUY_REQUEST',
          }),
        }),
        undefined,
      );
      expect(result.status).toBe('ACTIVE');
    });

    it('throws NotFoundException when post does not exist', async () => {
      mockPostRepository.findPostDetailById.mockResolvedValueOnce(null);

      await expect(service.activatePost('non-existent', ownerUser)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws ForbiddenException when caller is not the owner or admin', async () => {
      mockPostRepository.findPostDetailById.mockResolvedValueOnce({
        ...mockActiveSellPostDetail,
        post: { ...mockActiveSellPostDetail.post, status: 'HIDDEN' },
      });

      await expect(service.activatePost('post-1', strangerUser)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('throws ConflictException when post is already ACTIVE', async () => {
      mockPostRepository.findPostDetailById.mockResolvedValueOnce(mockActiveSellPostDetail);

      await expect(service.activatePost('post-1', ownerUser)).rejects.toThrow(
        ConflictException,
      );
    });

    it('throws ConflictException when post is SOLD or CLOSED', async () => {
      mockPostRepository.findPostDetailById.mockResolvedValueOnce({
        ...mockActiveSellPostDetail,
        post: { ...mockActiveSellPostDetail.post, status: 'CLOSED' },
      });

      await expect(service.activatePost('post-1', ownerUser)).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('markPostSold', () => {
    it('successfully marks an ACTIVE SELL post as SOLD', async () => {
      mockPostRepository.findPostDetailById
        .mockResolvedValueOnce(mockActiveSellPostDetail)
        .mockResolvedValueOnce({
          ...mockActiveSellPostDetail,
          post: {
            ...mockActiveSellPostDetail.post,
            status: 'SOLD',
            ended_at: new Date(),
          },
        });
      mockPostRepository.updatePostStatus.mockResolvedValueOnce({});

      const result = await service.markPostSold('post-1', ownerUser);

      expect(mockPostRepository.updatePostStatus).toHaveBeenCalledWith(
        'post-1',
        'SOLD',
        expect.objectContaining({ endedAt: expect.any(Date) }),
      );
      expect(mockPostRepository.insertStatusAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'user-owner',
          action: 'POST_MARK_SOLD',
          postId: 'post-1',
          details: expect.objectContaining({ previousStatus: 'ACTIVE', newStatus: 'SOLD' }),
        }),
        undefined,
      );
      expect(result.status).toBe('SOLD');
      expect(result.endedAt).toBeDefined();
    });

    it('successfully marks a HIDDEN SELL post as SOLD', async () => {
      mockPostRepository.findPostDetailById
        .mockResolvedValueOnce({
          ...mockActiveSellPostDetail,
          post: { ...mockActiveSellPostDetail.post, status: 'HIDDEN' },
        })
        .mockResolvedValueOnce({
          ...mockActiveSellPostDetail,
          post: {
            ...mockActiveSellPostDetail.post,
            status: 'SOLD',
            ended_at: new Date(),
          },
        });

      const result = await service.markPostSold('post-1', ownerUser);
      expect(result.status).toBe('SOLD');
    });

    it('throws NotFoundException when post does not exist', async () => {
      mockPostRepository.findPostDetailById.mockResolvedValueOnce(null);

      await expect(service.markPostSold('non-existent', ownerUser)).rejects.toThrow(
        NotFoundException,
      );
      expect(mockPostRepository.updatePostStatus).not.toHaveBeenCalled();
    });

    it('throws ForbiddenException when caller is not the owner or admin (CMP-42)', async () => {
      mockPostRepository.findPostDetailById.mockResolvedValueOnce(mockActiveSellPostDetail);

      await expect(service.markPostSold('post-1', strangerUser)).rejects.toThrow(
        ForbiddenException,
      );
      expect(mockPostRepository.updatePostStatus).not.toHaveBeenCalled();
      expect(mockPostRepository.insertStatusAuditLog).not.toHaveBeenCalled();
    });

    it('throws ConflictException when post is a BUY_REQUEST', async () => {
      mockPostRepository.findPostDetailById.mockResolvedValueOnce({
        ...mockActiveSellPostDetail,
        post: { ...mockActiveSellPostDetail.post, post_type: 'BUY_REQUEST' },
      });

      await expect(service.markPostSold('post-1', ownerUser)).rejects.toThrow(
        ConflictException,
      );
    });

    it('throws ConflictException when post is already SOLD', async () => {
      mockPostRepository.findPostDetailById.mockResolvedValueOnce({
        ...mockActiveSellPostDetail,
        post: { ...mockActiveSellPostDetail.post, status: 'SOLD' },
      });

      await expect(service.markPostSold('post-1', ownerUser)).rejects.toThrow(
        ConflictException,
      );
    });

    it('throws ConflictException when post is CLOSED', async () => {
      mockPostRepository.findPostDetailById.mockResolvedValueOnce({
        ...mockActiveSellPostDetail,
        post: { ...mockActiveSellPostDetail.post, status: 'CLOSED' },
      });

      await expect(service.markPostSold('post-1', ownerUser)).rejects.toThrow(
        ConflictException,
      );
    });

    it('assigns an eligible buyer and records it in the audit log', async () => {
      mockPostRepository.findPostDetailById
        .mockResolvedValueOnce(mockActiveSellPostDetail)
        .mockResolvedValueOnce({
          ...mockActiveSellPostDetail,
          post: { ...mockActiveSellPostDetail.post, status: 'SOLD', ended_at: new Date() },
        });
      mockPostRepository.findBuyerCandidates.mockResolvedValueOnce([
        candidateRow('user-buyer', { has_chat: true }),
      ]);

      await service.markPostSold('post-1', ownerUser, { buyerId: 'user-buyer' });

      expect(mockPostRepository.findBuyerCandidates).toHaveBeenCalledWith('post-1', 'user-owner');
      expect(mockPostRepository.updatePostStatus).toHaveBeenCalledWith(
        'post-1',
        'SOLD',
        expect.objectContaining({ endedAt: expect.any(Date), buyerId: 'user-buyer' }),
      );
      expect(mockPostRepository.insertStatusAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          details: expect.objectContaining({ buyerId: 'user-buyer' }),
        }),
        undefined,
      );
    });

    it('rejects a buyer who never interacted with the post (BUYER_NOT_ELIGIBLE)', async () => {
      mockPostRepository.findPostDetailById.mockResolvedValueOnce(mockActiveSellPostDetail);
      mockPostRepository.findBuyerCandidates.mockResolvedValueOnce([
        candidateRow('user-other', { has_chat: true }),
      ]);

      await expect(
        service.markPostSold('post-1', ownerUser, { buyerId: 'user-stranger' }),
      ).rejects.toMatchObject({
        constructor: UnprocessableEntityException,
        response: { code: 'BUYER_NOT_ELIGIBLE' },
      });
      expect(mockPostRepository.updatePostStatus).not.toHaveBeenCalled();
    });

    it('does not look up candidates when sold outside the platform', async () => {
      mockPostRepository.findPostDetailById
        .mockResolvedValueOnce(mockActiveSellPostDetail)
        .mockResolvedValueOnce({
          ...mockActiveSellPostDetail,
          post: { ...mockActiveSellPostDetail.post, status: 'SOLD', ended_at: new Date() },
        });

      await service.markPostSold('post-1', ownerUser, {});

      expect(mockPostRepository.findBuyerCandidates).not.toHaveBeenCalled();
      expect(mockPostRepository.updatePostStatus.mock.calls[0][2]).not.toHaveProperty('buyerId');
    });
  });

  describe('getBuyerCandidates', () => {
    it('maps chat / phone-reveal interactions for the owner', async () => {
      mockPostRepository.findPostDetailById.mockResolvedValueOnce(mockActiveSellPostDetail);
      mockPostRepository.findBuyerCandidates.mockResolvedValueOnce([
        candidateRow('u1', { has_chat: true, has_phone_reveal: true }),
        candidateRow('u2', { has_chat: true }),
        candidateRow('u3', { has_phone_reveal: true }),
      ]);

      const result = await service.getBuyerCandidates('post-1', ownerUser);

      expect(result.map((c) => [c.id, c.interaction])).toEqual([
        ['u1', 'BOTH'],
        ['u2', 'CHAT'],
        ['u3', 'PHONE_REVEAL'],
      ]);
      expect(result[0]).toEqual(
        expect.objectContaining({
          displayName: 'Buyer u1',
          lastInteractionAt: '2026-11-02T08:00:00.000Z',
        }),
      );
    });

    it('forbids non-owners', async () => {
      mockPostRepository.findPostDetailById.mockResolvedValueOnce(mockActiveSellPostDetail);
      await expect(service.getBuyerCandidates('post-1', strangerUser)).rejects.toThrow(
        ForbiddenException,
      );
      expect(mockPostRepository.findBuyerCandidates).not.toHaveBeenCalled();
    });

    it('rejects BUY_REQUEST posts', async () => {
      mockPostRepository.findPostDetailById.mockResolvedValueOnce({
        ...mockActiveSellPostDetail,
        post: { ...mockActiveSellPostDetail.post, post_type: 'BUY_REQUEST' },
      });
      await expect(service.getBuyerCandidates('post-1', ownerUser)).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('closePost', () => {
    it('successfully closes an ACTIVE post with reason', async () => {
      mockPostRepository.findPostDetailById
        .mockResolvedValueOnce(mockActiveSellPostDetail)
        .mockResolvedValueOnce({
          ...mockActiveSellPostDetail,
          post: {
            ...mockActiveSellPostDetail.post,
            status: 'CLOSED',
            close_reason: 'Đã tìm được người mua ngoài đời',
            ended_at: new Date(),
          },
        });
      mockPostRepository.updatePostStatus.mockResolvedValueOnce({});

      const result = await service.closePost('post-1', ownerUser, {
        reason: '  Đã tìm được người mua ngoài đời  ',
      });

      expect(mockPostRepository.updatePostStatus).toHaveBeenCalledWith(
        'post-1',
        'CLOSED',
        expect.objectContaining({
          closeReason: 'Đã tìm được người mua ngoài đời',
          endedAt: expect.any(Date),
        }),
      );
      expect(mockPostRepository.insertStatusAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'user-owner',
          action: 'POST_CLOSE',
          postId: 'post-1',
          details: expect.objectContaining({
            previousStatus: 'ACTIVE',
            newStatus: 'CLOSED',
            reason: 'Đã tìm được người mua ngoài đời',
          }),
        }),
        undefined,
      );
      expect(result.status).toBe('CLOSED');
      expect(result.closeReason).toBe('Đã tìm được người mua ngoài đời');
    });

    it('successfully closes an ACTIVE BUY_REQUEST post with valid reason (CMP-42)', async () => {
      const buyRequestDetail = {
        ...mockActiveSellPostDetail,
        post: {
          ...mockActiveSellPostDetail.post,
          id: 'post-buy-2',
          post_type: 'BUY_REQUEST',
          status: 'ACTIVE',
        },
      };
      mockPostRepository.findPostDetailById
        .mockResolvedValueOnce(buyRequestDetail)
        .mockResolvedValueOnce({
          ...buyRequestDetail,
          post: {
            ...buyRequestDetail.post,
            status: 'CLOSED',
            close_reason: 'Đã mua được giáo trình cần tìm',
            ended_at: new Date(),
          },
        });
      mockPostRepository.updatePostStatus.mockResolvedValueOnce({});

      const result = await service.closePost('post-buy-2', ownerUser, {
        reason: 'Đã mua được giáo trình cần tìm',
      });

      expect(mockPostRepository.updatePostStatus).toHaveBeenCalledWith(
        'post-buy-2',
        'CLOSED',
        expect.objectContaining({
          closeReason: 'Đã mua được giáo trình cần tìm',
          endedAt: expect.any(Date),
        }),
      );
      expect(mockPostRepository.insertStatusAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'user-owner',
          action: 'POST_CLOSE',
          postId: 'post-buy-2',
          details: expect.objectContaining({
            previousStatus: 'ACTIVE',
            newStatus: 'CLOSED',
            postType: 'BUY_REQUEST',
            reason: 'Đã mua được giáo trình cần tìm',
          }),
        }),
        undefined,
      );
      expect(result.status).toBe('CLOSED');
      expect(result.endedAt).toBeDefined();
    });

    it('throws NotFoundException when post does not exist', async () => {
      mockPostRepository.findPostDetailById.mockResolvedValueOnce(null);

      await expect(
        service.closePost('non-existent', ownerUser, { reason: 'Lý do hợp lệ' }),
      ).rejects.toThrow(NotFoundException);
      expect(mockPostRepository.updatePostStatus).not.toHaveBeenCalled();
    });

    it('throws ForbiddenException when caller is not the owner or admin (CMP-42)', async () => {
      mockPostRepository.findPostDetailById.mockResolvedValueOnce(mockActiveSellPostDetail);

      await expect(
        service.closePost('post-1', strangerUser, { reason: 'Người ngoài đóng hộ' }),
      ).rejects.toThrow(ForbiddenException);
      expect(mockPostRepository.updatePostStatus).not.toHaveBeenCalled();
      expect(mockPostRepository.insertStatusAuditLog).not.toHaveBeenCalled();
    });

    it('throws BadRequestException when reason is empty or only whitespace', async () => {
      mockPostRepository.findPostDetailById.mockResolvedValueOnce(mockActiveSellPostDetail);

      await expect(service.closePost('post-1', ownerUser, { reason: '   ' })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('throws ConflictException when post is already CLOSED', async () => {
      mockPostRepository.findPostDetailById.mockResolvedValueOnce({
        ...mockActiveSellPostDetail,
        post: { ...mockActiveSellPostDetail.post, status: 'CLOSED' },
      });

      await expect(
        service.closePost('post-1', ownerUser, { reason: 'Muốn đóng lại' }),
      ).rejects.toThrow(ConflictException);
    });

    it('throws ConflictException when post is SOLD', async () => {
      mockPostRepository.findPostDetailById.mockResolvedValueOnce({
        ...mockActiveSellPostDetail,
        post: { ...mockActiveSellPostDetail.post, status: 'SOLD' },
      });

      await expect(
        service.closePost('post-1', ownerUser, { reason: 'Muốn đóng lại' }),
      ).rejects.toThrow(ConflictException);
    });
  });
});

