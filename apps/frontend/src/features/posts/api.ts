import { ApiClient, ApiError } from '../../services/api';
import type {
  BuyerCandidate,
  CreatePostInput,
  MyPost,
  MyPostFilter,
  PostCategory,
  PostBuyer,
  PostDetail,
  PostImage,
  PostStatus,
  PostStatusChange,
  UpdatePostInput,
} from './types';

const postIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const statusAfterAction: Record<PostStatusChange['action'], PostStatus> = {
  hide: 'HIDDEN',
  activate: 'ACTIVE',
  sold: 'SOLD',
  close: 'CLOSED',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isAmount(value: unknown, minimum: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= minimum;
}

function isOptionalAmount(value: unknown): value is number | null | undefined {
  return value == null || isAmount(value, 0);
}

function isPostStatus(value: unknown): value is PostStatus {
  return value === 'ACTIVE' || value === 'HIDDEN' || value === 'SOLD' || value === 'CLOSED';
}

function invalidPost() {
  return new ApiError('Invalid post response', 200, 'INVALID_RESPONSE_DATA');
}

function postImage(value: unknown): PostImage {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    typeof value.url !== 'string' ||
    !/^https?:\/\//i.test(value.url) ||
    typeof value.sortOrder !== 'number' ||
    !Number.isInteger(value.sortOrder)
  ) {
    throw invalidPost();
  }
  return { id: value.id, url: value.url, sortOrder: value.sortOrder };
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function postBuyer(value: unknown): PostBuyer | null {
  if (value == null) return null;
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    !value.id.trim() ||
    typeof value.displayName !== 'string' ||
    !value.displayName.trim()
  ) {
    throw invalidPost();
  }
  return { id: value.id, displayName: value.displayName };
}

function buyerCandidate(value: unknown): BuyerCandidate {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    !uuidPattern.test(value.id) ||
    typeof value.displayName !== 'string' ||
    !value.displayName.trim() ||
    (value.interaction !== 'CHAT' &&
      value.interaction !== 'PHONE_REVEAL' &&
      value.interaction !== 'BOTH') ||
    typeof value.lastInteractionAt !== 'string' ||
    !Number.isFinite(Date.parse(value.lastInteractionAt))
  ) {
    throw new ApiError('Invalid buyer candidate response', 200, 'INVALID_RESPONSE_DATA');
  }
  return {
    id: value.id,
    displayName: value.displayName,
    interaction: value.interaction,
    lastInteractionAt: value.lastInteractionAt,
  };
}

function postDetail(value: unknown): PostDetail {
  if (!isRecord(value)) throw invalidPost();
  const { id, title, description, categoryId, province, status, createdAt, images, owner } = value;
  if (
    typeof id !== 'string' ||
    !postIdPattern.test(id) ||
    typeof title !== 'string' ||
    typeof description !== 'string' ||
    typeof categoryId !== 'string' ||
    typeof province !== 'string' ||
    !isPostStatus(status) ||
    typeof createdAt !== 'string' ||
    !Number.isFinite(Date.parse(createdAt)) ||
    !Array.isArray(images)
  ) {
    throw invalidPost();
  }

  const common = {
    id,
    owner:
      isRecord(owner) &&
      typeof owner.id === 'string' &&
      owner.id.trim() &&
      typeof owner.displayName === 'string' &&
      owner.displayName.trim()
        ? {
            id: owner.id,
            displayName: owner.displayName,
            ...(isAmount(owner.reputationScore, 0) && owner.reputationScore <= 5
              ? { reputationScore: owner.reputationScore }
              : {}),
          }
        : undefined,
    buyer: postBuyer(value.buyer),
    title,
    description,
    categoryId,
    province,
    status,
    createdAt,
    images: images.map(postImage).sort((first, second) => first.sortOrder - second.sortOrder),
  } as const;
  if (value.postType === 'SELL' && isRecord(value.sellDetail)) {
    const { price, condition, allowPhoneReveal } = value.sellDetail;
    if (
      isAmount(price, 0.01) &&
      typeof condition === 'string' &&
      typeof allowPhoneReveal === 'boolean'
    ) {
      return { ...common, postType: 'SELL', sellDetail: { price, condition, allowPhoneReveal } };
    }
  }
  if (value.postType === 'BUY_REQUEST' && isRecord(value.buyRequestDetail)) {
    const { budgetMin, budgetMax } = value.buyRequestDetail;
    if (isAmount(budgetMin, 0) && isAmount(budgetMax, budgetMin)) {
      return { ...common, postType: 'BUY_REQUEST', buyRequestDetail: { budgetMin, budgetMax } };
    }
  }
  throw invalidPost();
}

function myPost(value: unknown): MyPost {
  if (!isRecord(value)) throw invalidPost();
  const { id, title, postType, status, createdAt, thumbnailUrl, price, budgetMin, budgetMax } = value;
  if (
    typeof id !== 'string' ||
    !postIdPattern.test(id) ||
    typeof title !== 'string' ||
    (postType !== 'SELL' && postType !== 'BUY_REQUEST') ||
    !isPostStatus(status) ||
    typeof createdAt !== 'string' ||
    !Number.isFinite(Date.parse(createdAt)) ||
    (thumbnailUrl != null && typeof thumbnailUrl !== 'string') ||
    !isOptionalAmount(price) ||
    !isOptionalAmount(budgetMin) ||
    !isOptionalAmount(budgetMax)
  ) {
    throw invalidPost();
  }
  return { id, title, postType, status, createdAt, thumbnailUrl, price, budgetMin, budgetMax };
}

export function createPostsApi(client: ApiClient) {
  const postsApi = {
    async listPostCategories(signal?: AbortSignal): Promise<PostCategory[]> {
      const categories: PostCategory[] = [];
      for (let page = 1; ; page += 1) {
        const { data, meta } = await client.requestPaginated<unknown>(
          `/categories?page=${page}&limit=100`,
          { method: 'GET', signal },
        );
        if (meta.page !== page || !Number.isSafeInteger(meta.totalPages) || meta.totalPages < 0) {
          throw new ApiError('Invalid category pagination', 200, 'INVALID_RESPONSE_DATA');
        }
        for (const category of data) {
          if (
            !isRecord(category) ||
            typeof category.id !== 'string' ||
            !category.id.trim() ||
            typeof category.name !== 'string' ||
            !category.name.trim()
          ) {
            throw new ApiError('Invalid category response', 200, 'INVALID_RESPONSE_DATA');
          }
          categories.push({ id: category.id, name: category.name });
        }
        if (page >= meta.totalPages) return categories;
      }
    },
    async createPost(input: CreatePostInput, signal?: AbortSignal): Promise<PostDetail> {
      const body = new FormData();
      body.set('postType', input.postType);
      body.set('title', input.title.trim());
      body.set('description', input.description.trim());
      body.set('categoryId', input.categoryId);
      body.set('province', input.province.trim());
      if (input.postType === 'SELL') {
        body.set('price', String(input.price));
        body.set('condition', input.condition.trim());
        body.set('allowPhoneReveal', String(input.allowPhoneReveal));
      } else {
        body.set('budgetMin', String(input.budgetMin));
        body.set('budgetMax', String(input.budgetMax));
      }
      for (const image of input.images) body.append('images', image);

      const detail = postDetail(
        await client.request<unknown>('/posts', { method: 'POST', body, signal }),
      );
      if (detail.postType !== input.postType || detail.status !== 'ACTIVE') throw invalidPost();
      return detail;
    },
    async getPostDetail(id: string, signal?: AbortSignal): Promise<PostDetail> {
      if (!postIdPattern.test(id)) {
        throw new ApiError('Invalid post ID', 400, 'VALIDATION_FAILED');
      }
      const detail = postDetail(
        await client.request<unknown>(`/posts/${id}`, { method: 'GET', cache: 'no-store', signal }),
      );
      if (detail.id.toLowerCase() !== id.toLowerCase()) throw invalidPost();
      return detail;
    },
    async updatePost(id: string, input: UpdatePostInput, signal?: AbortSignal): Promise<PostDetail> {
      if (!postIdPattern.test(id)) {
        throw new ApiError('Invalid post ID', 400, 'VALIDATION_FAILED');
      }
      const payload =
        input.postType === 'SELL'
          ? {
              title: input.title.trim(),
              description: input.description.trim(),
              categoryId: input.categoryId,
              province: input.province.trim(),
              price: input.price,
              condition: input.condition.trim(),
              allowPhoneReveal: input.allowPhoneReveal,
            }
          : {
              title: input.title.trim(),
              description: input.description.trim(),
              categoryId: input.categoryId,
              province: input.province.trim(),
              budgetMin: input.budgetMin,
              budgetMax: input.budgetMax,
            };
      const detail = postDetail(
        await client.request<unknown>(`/posts/${id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
          cache: 'no-store',
          signal,
        }),
      );
      if (detail.id.toLowerCase() !== id.toLowerCase() || detail.postType !== input.postType) {
        throw invalidPost();
      }
      return detail;
    },
    async listMyPosts(filter: MyPostFilter, page: number, signal?: AbortSignal, limit = 20) {
      const query = new URLSearchParams({ page: String(page), limit: String(limit) });
      if (filter !== 'ALL') query.set('status', filter);
      const result = await client.requestPaginated<unknown>(`/me/posts?${query}`, {
        method: 'GET',
        cache: 'no-store',
        signal,
      });
      return { ...result, data: result.data.map(myPost) };
    },
    async changePostStatus(id: string, change: PostStatusChange, signal?: AbortSignal) {
      if (!postIdPattern.test(id)) {
        throw new ApiError('Invalid post ID', 400, 'VALIDATION_FAILED');
      }
      const detail = postDetail(
        await client.request<unknown>(`/posts/${id}/${change.action}`, {
          method: 'POST',
          body:
            change.action === 'close'
              ? JSON.stringify({ reason: change.reason.trim() })
              : change.action === 'sold'
                ? JSON.stringify(change.buyerId ? { buyerId: change.buyerId } : {})
                : undefined,
          signal,
        }),
      );
      if (detail.id.toLowerCase() !== id.toLowerCase() || detail.status !== statusAfterAction[change.action]) {
        throw invalidPost();
      }
      return detail;
    },
    async markSold(id: string, buyerId?: string, signal?: AbortSignal): Promise<PostDetail> {
      if (buyerId !== undefined && !uuidPattern.test(buyerId)) {
        throw new ApiError('Invalid buyer ID', 400, 'VALIDATION_FAILED');
      }
      const detail = await postsApi.changePostStatus(id, { action: 'sold', buyerId }, signal);
      if (buyerId && detail.buyer && detail.buyer.id.toLowerCase() !== buyerId.toLowerCase()) {
        throw invalidPost();
      }
      return detail;
    },
    async listBuyerCandidates(id: string, signal?: AbortSignal): Promise<BuyerCandidate[]> {
      if (!postIdPattern.test(id)) {
        throw new ApiError('Invalid post ID', 400, 'VALIDATION_FAILED');
      }
      const data = await client.request<unknown>(`/posts/${id}/buyer-candidates`, {
        method: 'GET',
        cache: 'no-store',
        signal,
      });
      if (!Array.isArray(data)) {
        throw new ApiError('Invalid buyer candidate response', 200, 'INVALID_RESPONSE_DATA');
      }
      return data.map(buyerCandidate);
    },
    async listPurchases(
      { page, limit = 20 }: { page: number; limit?: number },
      signal?: AbortSignal,
    ) {
      const query = new URLSearchParams({ page: String(page), limit: String(limit) });
      const result = await client.requestPaginated<unknown>(`/me/purchases?${query}`, {
        method: 'GET',
        cache: 'no-store',
        signal,
      });
      return { ...result, data: result.data.map(myPost) };
    },
    async revealSellerPhone(
      id: string,
      signal?: AbortSignal,
    ): Promise<{ phoneNumber: string | null; revealedAt: string }> {
      if (!postIdPattern.test(id)) {
        throw new ApiError('Invalid post ID', 400, 'VALIDATION_FAILED');
      }
      const result = await client.request<unknown>(`/posts/${id}/reveal-phone`, {
        method: 'POST',
        cache: 'no-store',
        signal,
      });
      if (!isRecord(result)) throw invalidPost();
      const { phoneNumber, revealedAt } = result;
      if (
        (phoneNumber != null && typeof phoneNumber !== 'string') ||
        typeof revealedAt !== 'string' ||
        !Number.isFinite(Date.parse(revealedAt))
      ) {
        throw invalidPost();
      }
      return { phoneNumber: phoneNumber?.trim() || null, revealedAt };
    },
  };
  return postsApi;
}
