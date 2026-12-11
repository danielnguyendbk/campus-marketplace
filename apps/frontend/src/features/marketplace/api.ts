import { ApiClient, ApiError } from '../../services/api';
import { canReadMarketplacePosts, type AuthSession, type VerificationStatus } from '../auth/types';
import type {
  AdminAuditLog,
  AuditLogFilter,
  AdminUser,
  AdminUserStatusUpdate,
  AdminVerification,
  AdminVerificationDetail,
  EvidenceFields,
  FeedItem,
  MarketplacePreferences,
  PersonalProfile,
  PostSearchQuery,
  PreferencesUpdate,
  ProfileUpdate,
  ReputationEvent,
  SearchPost,
  VerificationFilter,
  VerificationReview,
  VerificationState,
} from './types';

export function postSearchParams(query: PostSearchQuery) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  return params;
}

function isFeedItem(item: unknown): item is FeedItem {
  if (!item || typeof item !== 'object') return false;
  const { id, title, postType, thumbnailUrl, createdAt } = item as Record<string, unknown>;
  return (
    typeof id === 'string' &&
    Boolean(id) &&
    typeof title === 'string' &&
    (postType === 'SELL' || postType === 'BUY_REQUEST') &&
    isDate(createdAt) &&
    (thumbnailUrl == null || typeof thumbnailUrl === 'string')
  );
}

function isMatchReasonList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((reason) => typeof reason === 'string');
}

function isSearchPost(item: unknown): item is SearchPost {
  if (!isFeedItem(item)) return false;
  const { categoryId, province, status, price, budgetMin, budgetMax, matchedReasons } =
    item as unknown as Record<string, unknown>;
  return (
    typeof categoryId === 'string' &&
    typeof province === 'string' &&
    status === 'ACTIVE' &&
    [price, budgetMin, budgetMax].every(
      (amount) =>
        amount == null || (typeof amount === 'number' && Number.isFinite(amount) && amount >= 0),
    ) &&
    (matchedReasons === undefined || isMatchReasonList(matchedReasons))
  );
}

function isVerificationStatus(status: unknown): status is VerificationStatus {
  return (
    status === 'PENDING' || status === 'APPROVED' || status === 'REJECTED' || status === 'SUSPENDED'
  );
}

function isDate(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function isReputationScore(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 5;
}

function optionalProfileText(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim() || undefined : undefined;
}

function readPersonalProfile(value: unknown): PersonalProfile {
  if (value && typeof value === 'object') {
    const {
      id, displayName, schoolEmail, province, phoneNumber, verificationStatus,
      school, major, className, cohort, reputationScore, createdAt,
    } = value as Record<string, unknown>;
    if (
      typeof id === 'string' &&
      id &&
      typeof displayName === 'string' &&
      typeof schoolEmail === 'string' &&
      (province === null || typeof province === 'string') &&
      (phoneNumber == null || typeof phoneNumber === 'string') &&
      isVerificationStatus(verificationStatus)
    ) {
      return {
        id,
        displayName,
        schoolEmail,
        province,
        phoneNumber: phoneNumber ?? null,
        verificationStatus,
        school: optionalProfileText(school),
        major: optionalProfileText(major),
        className: optionalProfileText(className),
        cohort: optionalProfileText(cohort),
        reputationScore: isReputationScore(reputationScore) ? reputationScore : undefined,
        createdAt: isDate(createdAt) ? createdAt : undefined,
      };
    }
  }
  throw new ApiError('Invalid profile response', 200, 'INVALID_RESPONSE_DATA');
}

function readPreferences(value: unknown): MarketplacePreferences {
  if (value && typeof value === 'object') {
    const { favoriteCategoryIds, interestKeywords, updatedAt } = value as Record<string, unknown>;
    if (
      Array.isArray(favoriteCategoryIds) &&
      favoriteCategoryIds.every((entry) => typeof entry === 'string') &&
      Array.isArray(interestKeywords) &&
      interestKeywords.every((entry) => typeof entry === 'string') &&
      isDate(updatedAt)
    ) {
      return { favoriteCategoryIds, interestKeywords, updatedAt };
    }
  }
  throw new ApiError('Invalid preferences response', 200, 'INVALID_RESPONSE_DATA');
}

function adminVerification(value: unknown, expectedId?: string): AdminVerification {
  if (!value || typeof value !== 'object') {
    throw new ApiError('Invalid verification response', 200, 'INVALID_RESPONSE_DATA');
  }
  const {
    id,
    userId,
    status,
    schoolEmail,
    displayName,
    school,
    studentCode,
    submittedAt,
    reason,
    reviewedAt,
  } = value as Record<string, unknown>;
  if (
    typeof id !== 'string' ||
    !id ||
    (expectedId !== undefined && expectedId !== id) ||
    typeof userId !== 'string' ||
    !userId ||
    !isVerificationStatus(status) ||
    typeof schoolEmail !== 'string' ||
    typeof displayName !== 'string' ||
    (school != null && typeof school !== 'string') ||
    (studentCode != null && typeof studentCode !== 'string') ||
    !isDate(submittedAt) ||
    (reason != null && typeof reason !== 'string') ||
    (reviewedAt != null && !isDate(reviewedAt))
  ) {
    throw new ApiError('Invalid verification response', 200, 'INVALID_RESPONSE_DATA');
  }
  // Keep evidence URLs out of list and review responses.
  return {
    id,
    userId,
    status,
    schoolEmail,
    displayName,
    school: school ?? null,
    studentCode: studentCode ?? null,
    submittedAt,
    reason: reason ?? null,
    reviewedAt: reviewedAt ?? null,
  };
}

function newestVerificationFirst(first: AdminVerification, second: AdminVerification) {
  return Date.parse(second.submittedAt) - Date.parse(first.submittedAt) ||
    second.id.localeCompare(first.id);
}

function readAdminUser(value: unknown): AdminUser {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ApiError('Invalid admin user response', 200, 'INVALID_RESPONSE_DATA');
  }
  const { id, displayName, schoolEmail, role, verificationStatus, reputationScore, noResponseCount } =
    value as Record<string, unknown>;
  if (
    typeof id !== 'string' ||
    !id ||
    typeof displayName !== 'string' ||
    typeof schoolEmail !== 'string' ||
    (role !== 'ADMIN' && role !== 'USER') ||
    !isVerificationStatus(verificationStatus) ||
    !isReputationScore(reputationScore) ||
    typeof noResponseCount !== 'number' ||
    !Number.isSafeInteger(noResponseCount) ||
    noResponseCount < 0
  ) {
    throw new ApiError('Invalid admin user response', 200, 'INVALID_RESPONSE_DATA');
  }
  return { id, displayName, schoolEmail, role, verificationStatus, reputationScore, noResponseCount };
}

const adminUsersPath = '/admin/users';
const adminVerificationsPath = '/admin/verifications';
const adminReputationEventsPath = '/admin/reputation-events';

function readAuditLog(value: unknown): AdminAuditLog {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ApiError('Invalid audit log response', 200, 'INVALID_RESPONSE_DATA');
  }
  const { id, actorType, actorId, action, targetType, targetId, details, createdAt } =
    value as Record<string, unknown>;
  if (
    typeof id !== 'string' || !id || (actorType !== 'USER' && actorType !== 'SYSTEM') ||
    (actorId !== undefined && typeof actorId !== 'string') ||
    typeof action !== 'string' || typeof targetType !== 'string' || typeof targetId !== 'string' ||
    (details !== undefined && (!details || typeof details !== 'object' || Array.isArray(details))) ||
    !isDate(createdAt)
  ) throw new ApiError('Invalid audit log response', 200, 'INVALID_RESPONSE_DATA');
  return {
    id, actorType, actorId, action, targetType, targetId,
    details: details as Record<string, unknown> | undefined,
    createdAt,
  };
}

const evidenceImageTypes = ['image/jpeg', 'image/png', 'image/webp'];

function readReputationEvent(value: unknown): ReputationEvent {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ApiError('Invalid reputation event response', 200, 'INVALID_RESPONSE_DATA');
  }
  const { id, sellerId, reportCycleKey, delta, beforeScore, afterScore, reason, createdAt } =
    value as Record<string, unknown>;
  if (
    typeof id !== 'string' || !id ||
    typeof sellerId !== 'string' || !sellerId ||
    typeof reportCycleKey !== 'string' || !reportCycleKey ||
    typeof delta !== 'number' || !Number.isFinite(delta) ||
    !isReputationScore(beforeScore) || !isReputationScore(afterScore) ||
    typeof reason !== 'string' ||
    !isDate(createdAt)
  ) {
    throw new ApiError('Invalid reputation event response', 200, 'INVALID_RESPONSE_DATA');
  }
  return { id, sellerId, reportCycleKey, delta, beforeScore, afterScore, reason, createdAt };
}

function adminVerificationPath(id: string) {
  return `${adminVerificationsPath}/${encodeURIComponent(id)}`;
}

export function createMarketplaceApi(client: ApiClient) {
  async function activePostPage(path: string, signal?: AbortSignal) {
    const page = await client.requestPaginated<unknown>(path, { method: 'GET', signal });
    if (!page.data.every(isSearchPost)) {
      throw new ApiError('Invalid post summary response', 200, 'INVALID_RESPONSE_DATA');
    }
    return { ...page, data: page.data };
  }

  function verification(value: unknown): VerificationState {
    if (!value || typeof value !== 'object')
      throw new ApiError('Invalid verification response', 200, 'INVALID_RESPONSE_DATA');
    const state = value as Omit<VerificationState, 'submittedAt'> & {
      submittedAt?: string | null;
    };
    if (
      !isVerificationStatus(state.status) ||
      (state.reason != null && typeof state.reason !== 'string') ||
      (state.submittedAt != null && !isDate(state.submittedAt))
    ) {
      throw new ApiError('Invalid verification response', 200, 'INVALID_RESPONSE_DATA');
    }
    // Only retain public verification fields, never evidence URLs or uploaded images.
    return {
      status: state.status,
      reason: state.reason,
      submittedAt: state.submittedAt ?? undefined,
    };
  }
  return {
    async getPersonalProfile(signal?: AbortSignal) {
      return readPersonalProfile(
        await client.request<unknown>('/me', { method: 'GET', cache: 'no-store', signal }),
      );
    },
    async updatePersonalProfile(
      { displayName, province, phoneNumber }: ProfileUpdate,
      signal?: AbortSignal,
    ) {
      return readPersonalProfile(
        await client.request<unknown>('/me', {
          method: 'PATCH',
          body: JSON.stringify({ displayName, province, phoneNumber }),
          cache: 'no-store',
          signal,
        }),
      );
    },
    async getPreferences(signal?: AbortSignal) {
      return readPreferences(
        await client.request<unknown>('/me/preferences', {
          method: 'GET',
          cache: 'no-store',
          signal,
        }),
      );
    },
    async updatePreferences(
      { favoriteCategoryIds, interestKeywords }: PreferencesUpdate,
      signal?: AbortSignal,
    ) {
      return readPreferences(
        await client.request<unknown>('/me/preferences', {
          method: 'PATCH',
          body: JSON.stringify({ favoriteCategoryIds, interestKeywords }),
          cache: 'no-store',
          signal,
        }),
      );
    },
    async searchPosts(query: PostSearchQuery, signal?: AbortSignal) {
      const params = postSearchParams(query);
      params.set('limit', '12');
      return activePostPage(`/posts?${params}`, signal);
    },
    async getPostMatches(id: string, signal?: AbortSignal) {
      const page = await activePostPage(`/posts/${encodeURIComponent(id)}/matches?limit=4`, signal);
      return page.data;
    },
    async getFeed(
      signal?: AbortSignal,
      options: { page?: number; limit?: number; verificationStatus?: VerificationStatus } = {},
    ) {
      const { page, limit, verificationStatus } = options;
      const params = new URLSearchParams();
      if (page !== undefined) params.set('page', String(page));
      if (limit !== undefined) params.set('limit', String(limit));
      const query = params.toString();
      const result = await client.requestPaginated<unknown>(query ? `/feed?${query}` : '/feed', {
        method: 'GET',
        signal,
      });
      return {
        ...result,
        data: result.data.map((item) => {
          if (!isFeedItem(item)) {
            throw new ApiError('Invalid feed response', 200, 'INVALID_RESPONSE_DATA');
          }
          const { id, title, postType, thumbnailUrl, createdAt } = item;
          const matchedReasons =
            verificationStatus === 'APPROVED' && 'matchedReasons' in item
              ? item.matchedReasons
              : undefined;
          if (matchedReasons !== undefined && !isMatchReasonList(matchedReasons)) {
            throw new ApiError('Invalid feed response', 200, 'INVALID_RESPONSE_DATA');
          }
          return {
            id,
            title,
            postType,
            thumbnailUrl,
            createdAt,
            ...(matchedReasons === undefined ? {} : { matchedReasons }),
          };
        }),
      };
    },
    async getVerification(signal?: AbortSignal) {
      return verification(
        await client.request<unknown>('/me/verification', { method: 'GET', signal }),
      );
    },
    async submitEvidence(fields: EvidenceFields, cardImage: File, signal?: AbortSignal) {
      const body = new FormData();
      for (const [key, value] of Object.entries(fields))
        if (value.trim()) body.append(key, value.trim());
      body.append('cardImage', cardImage);
      return verification(
        await client.request<unknown>('/me/evidence', { method: 'POST', body, signal }),
      );
    },
    async listAuditLogs(filter: AuditLogFilter, page: number, signal?: AbortSignal) {
      const query = new URLSearchParams({ page: String(page), limit: '20' });
      if (filter.targetType.trim()) query.set('targetType', filter.targetType.trim());
      if (filter.targetId.trim()) query.set('targetId', filter.targetId.trim());
      const result = await client.requestPaginated<unknown>(`/admin/audit-logs?${query}`, {
        method: 'GET', cache: 'no-store', signal,
      });
      return { ...result, data: result.data.map(readAuditLog) };
    },
    async listReputationEvents(sellerId: string, page: number, signal?: AbortSignal, limit = 20) {
      const query = new URLSearchParams({ page: String(page), limit: String(limit) });
      const seller = sellerId.trim().toLowerCase();
      if (seller) query.set('sellerId', seller);
      const result = await client.requestPaginated<unknown>(`${adminReputationEventsPath}?${query}`, {
        method: 'GET',
        cache: 'no-store',
        signal,
      });
      const data = result.data.map(readReputationEvent);
      if (seller && data.some((event) => event.sellerId.toLowerCase() !== seller)) {
        throw new ApiError('Unexpected seller in reputation events', 200, 'INVALID_RESPONSE_DATA');
      }
      return { ...result, data };
    },
    async listAdminUsers(
      filter: VerificationFilter,
      page: number,
      signal?: AbortSignal,
      limit = 20,
    ) {
      const query = new URLSearchParams({ page: String(page), limit: String(limit) });
      if (filter !== 'ALL') query.set('status', filter);
      const result = await client.requestPaginated<unknown>(`${adminUsersPath}?${query}`, {
        method: 'GET',
        cache: 'no-store',
        signal,
      });
      return { data: result.data.map(readAdminUser), meta: result.meta };
    },
    async updateAdminUserStatus(
      id: string,
      { verificationStatus, reason }: AdminUserStatusUpdate,
      signal?: AbortSignal,
    ) {
      const result = readAdminUser(
        await client.request<unknown>(`${adminUsersPath}/${encodeURIComponent(id)}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ verificationStatus, reason: reason.trim() }),
          cache: 'no-store',
          signal,
        }),
      );
      if (result.id.toLowerCase() !== id.toLowerCase() || result.verificationStatus !== verificationStatus) {
        throw new ApiError('Unexpected admin user status', 200, 'INVALID_RESPONSE_DATA');
      }
      return result;
    },
    async listLatestAdminVerifications(filter: VerificationFilter, signal?: AbortSignal) {
      const latestByUser = new Map<string, AdminVerification>();
      const query = new URLSearchParams({ page: '1', limit: '100' });
      if (filter !== 'ALL') query.set('status', filter);

      for (let page = 1; ; page += 1) {
        signal?.throwIfAborted();
        query.set('page', String(page));
        const { data, meta } = await client.requestPaginated<unknown>(`${adminVerificationsPath}?${query}`, {
          method: 'GET',
          cache: 'no-store',
          signal,
        });
        if (meta.page !== page || !Number.isSafeInteger(meta.totalPages) || meta.totalPages < 0) {
          throw new ApiError('Invalid verification pagination', 200, 'INVALID_RESPONSE_DATA');
        }
        for (const row of data) {
          const record = adminVerification(row);
          const key = record.userId.toLowerCase();
          const current = latestByUser.get(key);
          if (!current || newestVerificationFirst(record, current) < 0) {
            latestByUser.set(key, record);
          }
        }
        if (page >= meta.totalPages) break;
      }
      return [...latestByUser.values()].sort(newestVerificationFirst);
    },
    async getAdminVerification(id: string, signal?: AbortSignal): Promise<AdminVerificationDetail> {
      const response = await client.request<unknown>(adminVerificationPath(id), {
        method: 'GET',
        cache: 'no-store',
        signal,
      });
      const detail = adminVerification(response, id);
      const { cardImageUrl } = response as Record<string, unknown>;
      return {
        ...detail,
        cardImageUrl: typeof cardImageUrl === 'string' && cardImageUrl.trim() ? cardImageUrl : null,
      };
    },
    getAdminEvidenceImage(resourceUrl: string, signal?: AbortSignal) {
      return client.requestPrivateImage(
        resourceUrl,
        `${adminVerificationsPath}/download`,
        evidenceImageTypes,
        signal,
      );
    },
    async reviewAdminVerification(id: string, review: VerificationReview, signal?: AbortSignal) {
      const result = adminVerification(
        await client.request<unknown>(adminVerificationPath(id), {
          method: 'PATCH',
          body: JSON.stringify(review),
          cache: 'no-store',
          signal,
        }),
        id,
      );
      if (result.status !== review.decision) {
        throw new ApiError('Unexpected verification result', 200, 'INVALID_RESPONSE_DATA');
      }
      return result;
    },
  };
}

export function marketplaceError(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Không thể kết nối. Vui lòng kiểm tra mạng và thử lại.';
  if (error.status === 401) return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
  if (error.status === 403) return 'Tài khoản hiện không được phép thực hiện thao tác này.';
  if (error.status === 413) return 'Ảnh vượt giới hạn 10 MB. Vui lòng chọn ảnh nhỏ hơn.';
  if (error.status === 415) return 'Định dạng ảnh chưa được hỗ trợ. Vui lòng chọn ảnh khác.';
  if (error.status === 429) return 'Bạn đã yêu cầu quá nhiều lần. Vui lòng chờ rồi thử lại.';
  if (error.status >= 500) return 'Hệ thống đang gặp sự cố. Vui lòng thử lại sau.';
  if (error.code.startsWith('INVALID_'))
    return 'Phản hồi hệ thống chưa hợp lệ. Vui lòng thử lại sau.';
  if ([400, 409, 422].includes(error.status)) return error.message;
  return 'Chưa thể hoàn thành yêu cầu. Vui lòng thử lại.';
}

export function canViewFeed(
  status: VerificationStatus,
  role: AuthSession['user']['role'],
): boolean {
  return status === 'PENDING' || canReadMarketplacePosts({ role, verificationStatus: status });
}
