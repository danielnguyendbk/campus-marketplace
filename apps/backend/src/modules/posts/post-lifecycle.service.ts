import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import { PoolClient } from 'pg';
import { AuthenticatedUser } from '../../common/auth/authenticated-user.interface';
import { PostgresService } from '../../database/postgres.service';
import { ClosePostDto } from './dto/close-post.dto';
import { MarkPostSoldDto } from './dto/mark-sold.dto';
import { BuyerCandidateDto, PostDetailDto, PostStatus, PostType } from './posts.types';
import { PostsService } from './posts.service';
import { PostRepository } from './repositories/post.repository';

@Injectable()
export class PostLifecycleService {
  constructor(
    private readonly postRepository: PostRepository,
    private readonly postsService: PostsService,
    @Optional() private readonly postgresService?: PostgresService,
  ) {}

  private async runInTransaction<T>(fn: (client?: PoolClient) => Promise<T>): Promise<T> {
    if (this.postgresService) {
      return this.postgresService.withTransaction((client) => fn(client));
    }
    return fn(undefined);
  }

  private async applyStatusTransition(params: {
    postId: string;
    user: AuthenticatedUser;
    action: string;
    previousStatus: PostStatus;
    newStatus: PostStatus;
    postType: PostType;
    options?: {
      closeReason?: string | null;
      endedAt?: Date | null;
      buyerId?: string | null;
    };
  }): Promise<void> {
    await this.runInTransaction(async (client) => {
      if (client) {
        await this.postRepository.updatePostStatus(
          params.postId,
          params.newStatus,
          params.options,
          client,
        );
      } else if (params.options) {
        await this.postRepository.updatePostStatus(params.postId, params.newStatus, params.options);
      } else {
        await this.postRepository.updatePostStatus(params.postId, params.newStatus);
      }
      await this.postRepository.insertStatusAuditLog?.(
        {
          actorId: params.user.id,
          action: params.action,
          postId: params.postId,
          details: {
            previousStatus: params.previousStatus,
            newStatus: params.newStatus,
            postType: params.postType,
            actorRole: params.user.role,
            ...(params.options?.closeReason ? { reason: params.options.closeReason } : {}),
            ...(params.options?.buyerId ? { buyerId: params.options.buyerId } : {}),
          },
        },
        client,
      );
    });
  }

  async hidePost(postId: string, user: AuthenticatedUser): Promise<PostDetailDto> {
    const found = await this.postRepository.findPostDetailById(postId);
    if (!found) {
      throw new NotFoundException({
        code: 'POST_NOT_FOUND',
        message: 'Không tìm thấy bài đăng.',
      });
    }

    const { post } = found;
    if (post.owner_id !== user.id && user.role !== 'ADMIN') {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Bạn không có quyền thay đổi trạng thái bài đăng này.',
      });
    }

    if (post.status === 'HIDDEN') {
      throw new ConflictException({
        code: 'POST_ALREADY_HIDDEN',
        message: 'Bài đăng hiện đã ở trạng thái ẩn.',
      });
    }

    if (post.status === 'SOLD' || post.status === 'CLOSED') {
      throw new ConflictException({
        code: 'POST_TERMINATED',
        message: 'Không thể ẩn bài đăng đã kết thúc (SOLD/CLOSED).',
      });
    }

    await this.applyStatusTransition({
      postId,
      user,
      action: 'POST_HIDE',
      previousStatus: post.status,
      newStatus: 'HIDDEN',
      postType: post.post_type,
    });

    const updated = await this.postRepository.findPostDetailById(postId);
    return this.postsService.mapPostDetailRow(updated!.post, updated!.images);
  }

  async activatePost(postId: string, user: AuthenticatedUser): Promise<PostDetailDto> {
    const found = await this.postRepository.findPostDetailById(postId);
    if (!found) {
      throw new NotFoundException({
        code: 'POST_NOT_FOUND',
        message: 'Không tìm thấy bài đăng.',
      });
    }

    const { post } = found;
    if (post.owner_id !== user.id && user.role !== 'ADMIN') {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Bạn không có quyền thay đổi trạng thái bài đăng này.',
      });
    }

    if (post.status === 'ACTIVE') {
      throw new ConflictException({
        code: 'POST_ALREADY_ACTIVE',
        message: 'Bài đăng hiện đang ở trạng thái hoạt động.',
      });
    }

    if (post.status === 'SOLD' || post.status === 'CLOSED') {
      throw new ConflictException({
        code: 'POST_TERMINATED',
        message: 'Không thể kích hoạt lại bài đăng đã kết thúc (SOLD/CLOSED).',
      });
    }

    await this.applyStatusTransition({
      postId,
      user,
      action: 'POST_ACTIVATE',
      previousStatus: post.status,
      newStatus: 'ACTIVE',
      postType: post.post_type,
    });

    const updated = await this.postRepository.findPostDetailById(postId);
    return this.postsService.mapPostDetailRow(updated!.post, updated!.images);
  }

  async getBuyerCandidates(
    postId: string,
    user: AuthenticatedUser,
  ): Promise<BuyerCandidateDto[]> {
    const found = await this.postRepository.findPostDetailById(postId);
    if (!found) {
      throw new NotFoundException({
        code: 'POST_NOT_FOUND',
        message: 'Không tìm thấy bài đăng.',
      });
    }

    const { post } = found;
    if (post.owner_id !== user.id && user.role !== 'ADMIN') {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Bạn không có quyền xem người mua của bài đăng này.',
      });
    }

    if (post.post_type !== 'SELL') {
      throw new ConflictException({
        code: 'INVALID_POST_TYPE',
        message: 'Chỉ tin đăng bán (SELL) mới có người mua.',
      });
    }

    const rows = await this.postRepository.findBuyerCandidates(post.id, post.owner_id);
    return rows.map((row) => ({
      id: row.user_id,
      displayName: row.display_name,
      interaction:
        row.has_chat && row.has_phone_reveal ? 'BOTH' : row.has_chat ? 'CHAT' : 'PHONE_REVEAL',
      lastInteractionAt:
        row.last_interaction_at instanceof Date
          ? row.last_interaction_at.toISOString()
          : new Date(row.last_interaction_at).toISOString(),
    }));
  }

  async markPostSold(
    postId: string,
    user: AuthenticatedUser,
    dto: MarkPostSoldDto = {},
  ): Promise<PostDetailDto> {
    const found = await this.postRepository.findPostDetailById(postId);
    if (!found) {
      throw new NotFoundException({
        code: 'POST_NOT_FOUND',
        message: 'Không tìm thấy bài đăng.',
      });
    }

    const { post } = found;
    if (post.owner_id !== user.id && user.role !== 'ADMIN') {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Bạn không có quyền thay đổi trạng thái bài đăng này.',
      });
    }

    if (post.post_type !== 'SELL') {
      throw new ConflictException({
        code: 'INVALID_POST_TYPE',
        message: 'Tính năng đánh dấu đã bán chỉ áp dụng cho tin đăng bán (SELL).',
      });
    }

    if (post.status === 'SOLD') {
      throw new ConflictException({
        code: 'POST_ALREADY_SOLD',
        message: 'Bài đăng đã được đánh dấu bán trước đó.',
      });
    }

    if (post.status === 'CLOSED') {
      throw new ConflictException({
        code: 'POST_TERMINATED',
        message: 'Bài đăng đã đóng, không thể chuyển sang đã bán.',
      });
    }

    const buyerId = dto.buyerId ?? null;
    if (buyerId) {
      const candidates = await this.postRepository.findBuyerCandidates(post.id, post.owner_id);
      if (!candidates.some((candidate) => candidate.user_id === buyerId)) {
        throw new UnprocessableEntityException({
          code: 'BUYER_NOT_ELIGIBLE',
          message:
            'Người mua phải là người đã nhắn tin hoặc đã xem số điện thoại của tin đăng này.',
        });
      }
    }

    await this.applyStatusTransition({
      postId,
      user,
      action: 'POST_MARK_SOLD',
      previousStatus: post.status,
      newStatus: 'SOLD',
      postType: post.post_type,
      options: buyerId ? { endedAt: new Date(), buyerId } : { endedAt: new Date() },
    });

    const updated = await this.postRepository.findPostDetailById(postId);
    return this.postsService.mapPostDetailRow(updated!.post, updated!.images);
  }

  async closePost(
    postId: string,
    user: AuthenticatedUser,
    dto: ClosePostDto,
  ): Promise<PostDetailDto> {
    const found = await this.postRepository.findPostDetailById(postId);
    if (!found) {
      throw new NotFoundException({
        code: 'POST_NOT_FOUND',
        message: 'Không tìm thấy bài đăng.',
      });
    }

    const { post } = found;
    if (post.owner_id !== user.id && user.role !== 'ADMIN') {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Bạn không có quyền thay đổi trạng thái bài đăng này.',
      });
    }

    const reason = dto.reason?.trim();
    if (!reason) {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'Lý do đóng bài đăng không được để trống.',
        details: [{ field: 'reason', message: 'Lý do đóng bài đăng không được để trống.' }],
      });
    }

    if (post.status === 'CLOSED') {
      throw new ConflictException({
        code: 'POST_ALREADY_CLOSED',
        message: 'Bài đăng đã được đóng trước đó.',
      });
    }

    if (post.status === 'SOLD') {
      throw new ConflictException({
        code: 'POST_TERMINATED',
        message: 'Bài đăng đã bán, không thể đóng.',
      });
    }

    await this.applyStatusTransition({
      postId,
      user,
      action: 'POST_CLOSE',
      previousStatus: post.status,
      newStatus: 'CLOSED',
      postType: post.post_type,
      options: {
        closeReason: reason,
        endedAt: new Date(),
      },
    });

    const updated = await this.postRepository.findPostDetailById(postId);
    return this.postsService.mapPostDetailRow(updated!.post, updated!.images);
  }
}

