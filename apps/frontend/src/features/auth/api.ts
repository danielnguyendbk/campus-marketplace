import { api, ApiClient, ApiError, API_BASE_URL, type ApiTransport } from '../../services/api';
import { createAuthMockAdapter } from './mock-adapter';
import { createChatApi } from '../chat/api';
import type { ChatConversation } from '../chat/types';
import { createMarketplaceApi } from '../marketplace/api';
import { createPostsApi } from '../posts/api';
import { createReportsApi } from '../reports/api';
import { createNotificationsApi } from '../notifications/api';
import { createRealtimeClient, type RealtimeSocketFactory } from '../realtime/client';
import {
  canPublishMarketplacePosts,
  canReadMarketplacePosts,
  isAuthSession,
  type AuthMode,
  type AuthSession,
  type LoginBody,
  type RequestOtpBody,
  type RegisterBody,
  type SimpleMessage,
  type VerifyOtpBody,
  type VerifyOtpResult,
} from './types';

export const AUTH_MODE: AuthMode =
  process.env.NEXT_PUBLIC_AUTH_API_MODE === 'mock' ? 'mock' : 'live';

export const SESSION_STORAGE_KEY = 'campus-marketplace.session.v1';
/** Stored sessions closer than this to expiry are discarded instead of restored. */
const SESSION_RESTORE_MARGIN_MS = 5_000;
const MAX_TIMEOUT_MS = 2_147_483_647;

/** Subset of the Web Storage API used to persist the session (injectable for tests). */
export type SessionStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

interface StoredSession {
  session: AuthSession;
  expiresAt: number;
}

function defaultSessionStore(mode: AuthMode, transport?: ApiTransport): SessionStore | null {
  if (mode !== 'live' || transport || typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function readStoredSession(store: SessionStore | null): StoredSession | null {
  if (!store) return null;
  let raw: string | null;
  try {
    raw = store.getItem(SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (value && typeof value === 'object') {
      const { session, expiresAt } = value as Record<string, unknown>;
      if (
        isAuthSession(session) &&
        session.user.verificationStatus !== 'SUSPENDED' &&
        typeof expiresAt === 'number' &&
        Number.isFinite(expiresAt) &&
        expiresAt - Date.now() > SESSION_RESTORE_MARGIN_MS
      ) {
        return { session, expiresAt };
      }
    }
  } catch {
    // Corrupted entry: fall through and discard it.
  }
  removeStoredSession(store);
  return null;
}

function writeStoredSession(store: SessionStore | null, value: StoredSession) {
  try {
    store?.setItem(SESSION_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Private mode or quota exceeded: the session simply stays in memory.
  }
}

function removeStoredSession(store: SessionStore | null) {
  try {
    store?.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage access errors.
  }
}

export function createAuthApi(
  mode: AuthMode = 'live',
  transport?: ApiTransport,
  realtimeFactory?: RealtimeSocketFactory,
  sessionStore: SessionStore | null = defaultSessionStore(mode, transport),
) {
  const client =
    transport || mode === 'mock'
      ? new ApiClient(API_BASE_URL, transport ?? createAuthMockAdapter())
      : api;
  let currentSession: AuthSession | null = null;
  let sessionExpiresAt = 0;
  let expiration: ReturnType<typeof setTimeout> | undefined;
  let sessionVersion = 0;
  const listeners = new Set<() => void>();
  const conversationPosts = new Map<string, string>();
  const reportInteractions = new Set<string>();
  const chat = createChatApi(client);
  const marketplace = createMarketplaceApi(client);
  const posts = createPostsApi(client);
  const reports = createReportsApi(client);
  const notifications = createNotificationsApi(client);
  const notify = () => listeners.forEach((listener) => listener());
  const realtime = createRealtimeClient({
    baseUrl: API_BASE_URL,
    enabled: mode === 'live' && !transport,
    socketFactory: realtimeFactory,
    onSessionRevoked: () => {
      clearSession();
    },
  });
  function resetSessionState() {
    clearTimeout(expiration);
    sessionVersion += 1;
    currentSession = null;
    conversationPosts.clear();
    reportInteractions.clear();
    client.setToken(null);
  }
  function clearSession() {
    resetSessionState();
    removeStoredSession(sessionStore);
    realtime.syncSession(null);
    notify();
  }
  function applySession(session: AuthSession, expiresAt: number) {
    clearTimeout(expiration);
    currentSession = session;
    sessionExpiresAt = expiresAt;
    client.setToken(session.accessToken);
    realtime.syncSession(session);
    expiration = setTimeout(
      clearSession,
      Math.min(Math.max(expiresAt - Date.now(), 0), MAX_TIMEOUT_MS),
    );
  }
  /** Persist in-place changes (display name, verification status) of the current session. */
  function persistCurrentSession() {
    if (currentSession) {
      writeStoredSession(sessionStore, { session: currentSession, expiresAt: sessionExpiresAt });
    }
  }
  function syncFromStorage() {
    const stored = readStoredSession(sessionStore);
    if (!stored) {
      if (currentSession) {
        resetSessionState();
        realtime.syncSession(null);
        notify();
      }
      return;
    }
    if (currentSession?.accessToken === stored.session.accessToken) {
      if (JSON.stringify(currentSession) === JSON.stringify(stored.session)) return;
      currentSession = stored.session;
      realtime.syncSession(stored.session);
      notify();
      return;
    }
    // Another tab signed in (possibly as a different user): drop per-session caches first.
    if (currentSession) resetSessionState();
    applySession(stored.session, stored.expiresAt);
    notify();
  }
  function isCurrentRequest(version: number, signal?: AbortSignal) {
    return version === sessionVersion && !signal?.aborted;
  }
  function rememberReportInteraction(postId: string) {
    const key = postId.toLowerCase();
    if (reportInteractions.has(key)) return;
    reportInteractions.add(key);
    notify();
  }
  function rememberConversations(conversations: readonly ChatConversation[]) {
    const before = reportInteractions.size;
    for (const conversation of conversations) {
      const postId = conversation.postId.toLowerCase();
      conversationPosts.set(conversation.id.toLowerCase(), postId);
      if (conversation.lastMessageAt) reportInteractions.add(postId);
    }
    if (reportInteractions.size !== before) notify();
  }
  function rememberMessage(conversationId: string, version: number, signal?: AbortSignal) {
    const postId = conversationPosts.get(conversationId.toLowerCase());
    if (postId && isCurrentRequest(version, signal)) rememberReportInteraction(postId);
  }
  function requireSessionUser() {
    if (!currentSession) {
      throw new ApiError('Authentication required', 401, 'UNAUTHORIZED');
    }
    return currentSession.user;
  }
  function requireAdminSession() {
    if (requireSessionUser().role !== 'ADMIN') {
      throw new ApiError('Admin role required', 403, 'FORBIDDEN');
    }
  }
  function requirePublishingSession() {
    const user = requireSessionUser();
    if (user.role === 'ADMIN') {
      throw new ApiError('Student role required', 403, 'FORBIDDEN');
    }
    if (!canPublishMarketplacePosts(user)) {
      throw new ApiError('Verification required', 403, 'ACCOUNT_NOT_VERIFIED');
    }
  }
  function requireMarketplaceSession() {
    if (!canReadMarketplacePosts(requireSessionUser())) {
      throw new ApiError('Verification required', 403, 'ACCOUNT_NOT_VERIFIED');
    }
  }
  function acceptSession(result: unknown, registration = false, signal?: AbortSignal): AuthSession {
    if (signal?.aborted) throw new DOMException('Request aborted', 'AbortError');
    if (
      !isAuthSession(result) ||
      (registration &&
        (result.user.role !== 'USER' || result.user.verificationStatus !== 'PENDING'))
    ) {
      throw new ApiError('Invalid authentication session', 200, 'INVALID_AUTH_SESSION');
    }
    if (result.user.verificationStatus === 'SUSPENDED') {
      throw new ApiError('Tài khoản đang bị đình chỉ.', 403, 'ACCOUNT_SUSPENDED');
    }
    const expiresAt = Date.now() + result.expiresIn * 1000;
    applySession(result, expiresAt);
    writeStoredSession(sessionStore, { session: result, expiresAt });
    notify();
    return result;
  }
  const restored = readStoredSession(sessionStore);
  if (restored) applySession(restored.session, restored.expiresAt);
  if (sessionStore && typeof window !== 'undefined') {
    window.addEventListener('storage', (event) => {
      if (event.key === null || event.key === SESSION_STORAGE_KEY) syncFromStorage();
    });
  }
  return {
    mode,
    clearSession,
    subscribeConversationMessages(
      conversationId: string,
      listener: Parameters<typeof realtime.subscribeConversationMessages>[1],
    ) {
      const version = sessionVersion;
      return realtime.subscribeConversationMessages(conversationId, (message) => {
        rememberMessage(conversationId, version);
        listener(message);
      });
    },
    subscribeNotifications: realtime.subscribeNotifications,
    subscribeReportUpdates: realtime.subscribeReportUpdates,
    getSession: () => currentSession,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getFeed: marketplace.getFeed,
    async listNotifications(...args: Parameters<typeof notifications.listNotifications>) {
      requireSessionUser();
      return notifications.listNotifications(...args);
    },
    async markNotificationRead(...args: Parameters<typeof notifications.markNotificationRead>) {
      requireSessionUser();
      return notifications.markNotificationRead(...args);
    },
    async getPersonalProfile(signal?: AbortSignal) {
      const user = requireSessionUser();
      const profile = await marketplace.getPersonalProfile(signal);
      if (profile.id !== user.id)
        throw new ApiError('Unexpected profile', 200, 'INVALID_RESPONSE_DATA');
      return profile;
    },
    async updatePersonalProfile(...args: Parameters<typeof marketplace.updatePersonalProfile>) {
      requirePublishingSession();
      const activeToken = currentSession?.accessToken;
      const user = requireSessionUser();
      const profile = await marketplace.updatePersonalProfile(...args);
      if (profile.id !== user.id)
        throw new ApiError('Unexpected profile', 200, 'INVALID_RESPONSE_DATA');
      if (
        !args[1]?.aborted &&
        currentSession &&
        currentSession.accessToken === activeToken &&
        currentSession.user.displayName !== profile.displayName
      ) {
        currentSession = {
          ...currentSession,
          user: { ...currentSession.user, displayName: profile.displayName },
        };
        persistCurrentSession();
        notify();
      }
      return profile;
    },
    async getPreferences(signal?: AbortSignal) {
      requirePublishingSession();
      return marketplace.getPreferences(signal);
    },
    async updatePreferences(...args: Parameters<typeof marketplace.updatePreferences>) {
      requirePublishingSession();
      return marketplace.updatePreferences(...args);
    },
    async searchPosts(...args: Parameters<typeof marketplace.searchPosts>) {
      requireMarketplaceSession();
      return marketplace.searchPosts(...args);
    },
    async getPostMatches(...args: Parameters<typeof marketplace.getPostMatches>) {
      requireMarketplaceSession();
      return marketplace.getPostMatches(...args);
    },
    async listMarketplaceCategories(...args: Parameters<typeof posts.listPostCategories>) {
      requireMarketplaceSession();
      return posts.listPostCategories(...args);
    },
    listLatestAdminVerifications: marketplace.listLatestAdminVerifications,
    getAdminVerification: marketplace.getAdminVerification,
    reviewAdminVerification: marketplace.reviewAdminVerification,
    async listReputationEvents(...args: Parameters<typeof marketplace.listReputationEvents>) {
      requireAdminSession();
      return marketplace.listReputationEvents(...args);
    },
    async listAuditLogs(...args: Parameters<typeof marketplace.listAuditLogs>) {
      requireAdminSession();
      return marketplace.listAuditLogs(...args);
    },
    async listAdminUsers(...args: Parameters<typeof marketplace.listAdminUsers>) {
      requireAdminSession();
      return marketplace.listAdminUsers(...args);
    },
    async updateAdminUserStatus(...args: Parameters<typeof marketplace.updateAdminUserStatus>) {
      requireAdminSession();
      return marketplace.updateAdminUserStatus(...args);
    },
    async getAdminEvidenceImage(url: string, signal?: AbortSignal) {
      if (!currentSession) {
        throw new ApiError('Authentication required', 401, 'UNAUTHORIZED');
      }
      if (currentSession.user.role !== 'ADMIN') {
        throw new ApiError('Admin role required', 403, 'FORBIDDEN');
      }
      return marketplace.getAdminEvidenceImage(url, signal);
    },
    async listPostCategories(...args: Parameters<typeof posts.listPostCategories>) {
      requirePublishingSession();
      return posts.listPostCategories(...args);
    },
    async createPost(...args: Parameters<typeof posts.createPost>) {
      requirePublishingSession();
      return posts.createPost(...args);
    },
    async getPostDetail(...args: Parameters<typeof posts.getPostDetail>) {
      requireMarketplaceSession();
      return posts.getPostDetail(...args);
    },
    async updatePost(...args: Parameters<typeof posts.updatePost>) {
      requirePublishingSession();
      return posts.updatePost(...args);
    },
    async listMyPosts(...args: Parameters<typeof posts.listMyPosts>) {
      requirePublishingSession();
      return posts.listMyPosts(...args);
    },
    async changePostStatus(...args: Parameters<typeof posts.changePostStatus>) {
      requirePublishingSession();
      return posts.changePostStatus(...args);
    },
    async markSold(...args: Parameters<typeof posts.markSold>) {
      requirePublishingSession();
      return posts.markSold(...args);
    },
    async listBuyerCandidates(...args: Parameters<typeof posts.listBuyerCandidates>) {
      requirePublishingSession();
      return posts.listBuyerCandidates(...args);
    },
    async listPurchases(...args: Parameters<typeof posts.listPurchases>) {
      requirePublishingSession();
      return posts.listPurchases(...args);
    },
    async revealSellerPhone(...args: Parameters<typeof posts.revealSellerPhone>) {
      requirePublishingSession();
      const version = sessionVersion;
      const result = await posts.revealSellerPhone(...args);
      if (isCurrentRequest(version, args[1])) rememberReportInteraction(args[0]);
      return result;
    },
    async openConversation(...args: Parameters<typeof chat.openConversation>) {
      requirePublishingSession();
      const version = sessionVersion;
      const result = await chat.openConversation(...args);
      if (isCurrentRequest(version, args[1])) rememberConversations([result]);
      return result;
    },
    async listConversations(...args: Parameters<typeof chat.listConversations>) {
      requirePublishingSession();
      const version = sessionVersion;
      const result = await chat.listConversations(...args);
      if (isCurrentRequest(version, args[1])) rememberConversations(result.data);
      return result;
    },
    async listMessages(...args: Parameters<typeof chat.listMessages>) {
      requirePublishingSession();
      const version = sessionVersion;
      const result = await chat.listMessages(...args);
      if (result.data.length > 0) rememberMessage(args[0], version, args[2]);
      return result;
    },
    async sendTextMessage(...args: Parameters<typeof chat.sendTextMessage>) {
      requirePublishingSession();
      const version = sessionVersion;
      const result = await chat.sendTextMessage(...args);
      rememberMessage(result.conversationId, version, args[2]);
      return result;
    },
    async sendAttachment(...args: Parameters<typeof chat.sendAttachment>) {
      requirePublishingSession();
      const version = sessionVersion;
      const result = await chat.sendAttachment(...args);
      rememberMessage(result.conversationId, version, args[2]);
      return result;
    },
    async downloadAttachment(...args: Parameters<typeof chat.downloadAttachment>) {
      requirePublishingSession();
      return chat.downloadAttachment(...args);
    },
    hasReportInteraction(postId: string) {
      return reportInteractions.has(postId.toLowerCase());
    },
    async checkReportChatInteraction(postId: string, sellerId: string, signal?: AbortSignal) {
      requirePublishingSession();
      const version = sessionVersion;
      const postKey = postId.toLowerCase();
      const sellerKey = sellerId.toLowerCase();
      let page = 1;
      while (isCurrentRequest(version, signal) && !reportInteractions.has(postKey)) {
        const result = await chat.listConversations({ page, limit: 100 }, signal);
        if (!isCurrentRequest(version, signal)) return;
        const conversation = result.data.find((item) =>
          item.postId.toLowerCase() === postKey &&
          item.members.some((member) => member.id.toLowerCase() === sellerKey),
        );
        if (conversation) {
          rememberConversations([conversation]);
          if (!conversation.lastMessageAt) {
            const history = await chat.listMessages(conversation.id, { limit: 1 }, signal);
            if (history.data.length > 0) rememberMessage(conversation.id, version, signal);
          }
          return;
        }
        if (page >= result.meta.totalPages || result.data.length === 0) return;
        page += 1;
      }
    },
    async listAdminReports(...args: Parameters<typeof reports.listAdminReports>) {
      requireAdminSession();
      return reports.listAdminReports(...args);
    },
    async getAdminReport(...args: Parameters<typeof reports.getAdminReport>) {
      requireAdminSession();
      return reports.getAdminReport(...args);
    },
    async downloadAdminReportEvidence(...args: Parameters<typeof reports.downloadAdminReportEvidence>) {
      requireAdminSession();
      return reports.downloadAdminReportEvidence(...args);
    },
    async resolveAdminReport(...args: Parameters<typeof reports.resolveAdminReport>) {
      requireAdminSession();
      return reports.resolveAdminReport(...args);
    },
    async createReport(...args: Parameters<typeof reports.createReport>) {
      requirePublishingSession();
      return reports.createReport(...args);
    },
    async listMyReports(...args: Parameters<typeof reports.listMyReports>) {
      requirePublishingSession();
      return reports.listMyReports(...args);
    },
    async getReport(...args: Parameters<typeof reports.getReport>) {
      requirePublishingSession();
      return reports.getReport(...args);
    },
    async submitSellerResponse(...args: Parameters<typeof reports.submitSellerResponse>) {
      requirePublishingSession();
      return reports.submitSellerResponse(...args);
    },
    async getVerification(signal?: AbortSignal) {
      const activeToken = currentSession?.accessToken;
      const state = await marketplace.getVerification(signal);
      if (
        !signal?.aborted &&
        currentSession &&
        currentSession.accessToken === activeToken &&
        state.status !== currentSession.user.verificationStatus
      ) {
        if (state.status === 'SUSPENDED') clearSession();
        else {
          currentSession = {
            ...currentSession,
            user: { ...currentSession.user, verificationStatus: state.status },
          };
          persistCurrentSession();
          realtime.syncSession(currentSession);
          notify();
        }
      }
      return state;
    },
    async submitEvidence(...args: Parameters<typeof marketplace.submitEvidence>) {
      const activeToken = currentSession?.accessToken;
      const state = await marketplace.submitEvidence(...args);
      if (!args[2]?.aborted && currentSession && currentSession.accessToken === activeToken) {
        if (state.status === 'SUSPENDED') clearSession();
        else {
          currentSession = {
            ...currentSession,
            user: { ...currentSession.user, verificationStatus: state.status },
          };
          persistCurrentSession();
          realtime.syncSession(currentSession);
          notify();
        }
      }
      return state;
    },
    async requestOtp(body: RequestOtpBody, signal?: AbortSignal): Promise<SimpleMessage> {
      const result = await client.request<SimpleMessage>('/auth/request-otp', {
        method: 'POST',
        body: JSON.stringify({ email: body.email }),
        signal,
      });
      if (!result || result.success !== true || typeof result.message !== 'string') {
        throw new ApiError('Invalid OTP request response', 200, 'INVALID_AUTH_RESPONSE');
      }
      return result;
    },
    async verifyOtp(body: VerifyOtpBody, signal?: AbortSignal): Promise<VerifyOtpResult> {
      const result = await client.request<VerifyOtpResult>('/auth/verify-otp', {
        method: 'POST',
        body: JSON.stringify({ email: body.email, code: body.code }),
        signal,
      });
      if (
        !result ||
        typeof result.otpTicket !== 'string' ||
        !result.otpTicket ||
        !Number.isInteger(result.expiresIn) ||
        result.expiresIn <= 0
      ) {
        throw new ApiError('Invalid OTP verification response', 200, 'INVALID_AUTH_RESPONSE');
      }
      return result;
    },
    async register(body: RegisterBody, signal?: AbortSignal): Promise<AuthSession> {
      return acceptSession(
        await client.request<unknown>('/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            otpTicket: body.otpTicket,
            displayName: body.displayName,
            password: body.password,
          }),
          signal,
        }),
        true,
        signal,
      );
    },
    async login(body: LoginBody, signal?: AbortSignal): Promise<AuthSession> {
      return acceptSession(
        await client.request<unknown>('/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email: body.email, password: body.password }),
          signal,
        }),
        false,
        signal,
      );
    },
  };
}
export type AuthApi = ReturnType<typeof createAuthApi>;
export const authApi = createAuthApi(AUTH_MODE);

export function authErrorMessage(
  error: unknown,
  action: 'login' | 'request' | 'verify' | 'register',
): string {
  if (!(error instanceof ApiError)) return 'Không thể kết nối. Vui lòng kiểm tra mạng và thử lại.';
  if (
    error.code.startsWith('INVALID_RESPONSE') ||
    error.code === 'INVALID_JSON' ||
    error.code.startsWith('INVALID_AUTH')
  ) {
    return 'Chưa thể xác nhận phản hồi từ hệ thống. Vui lòng thử lại sau.';
  }
  if (error.status >= 500) return 'Hệ thống đang gặp sự cố. Vui lòng thử lại sau.';
  if (error.status === 401)
    return action === 'login'
      ? 'Email hoặc mật khẩu chưa đúng. Vui lòng thử lại.'
      : 'Phiên xác thực không hợp lệ. Vui lòng thực hiện lại.';
  if (error.status === 403) return 'Tài khoản hiện không được phép thực hiện thao tác này.';
  if (error.status === 429) {
    if (error.code === 'OTP_ATTEMPTS_EXCEEDED')
      return 'Bạn đã nhập sai OTP quá số lần cho phép. Vui lòng yêu cầu mã mới bằng nút “Gửi lại mã”.';
    if (error.code === 'OTP_RATE_LIMITED')
      return 'Bạn đã yêu cầu mã OTP quá nhiều lần. Vui lòng chờ trước khi gửi lại mã.';
    return 'Bạn đã yêu cầu quá nhiều lần. Vui lòng chờ một lát rồi thử lại.';
  }
  if ([400, 409, 422].includes(error.status)) return error.message;
  return 'Yêu cầu chưa thành công. Vui lòng thử lại.';
}
