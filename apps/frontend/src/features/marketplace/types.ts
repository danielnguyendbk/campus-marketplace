import type { AuthSession, VerificationStatus } from '../auth/types';

export interface FeedItem {
  id: string;
  title: string;
  postType: 'SELL' | 'BUY_REQUEST';
  thumbnailUrl?: string | null;
  createdAt: string;
}

export interface PostSearchQuery {
  q?: string;
  type?: FeedItem['postType'];
  categoryId?: string;
  province?: string;
  min?: number;
  max?: number;
  page?: number;
}

export interface SearchPost extends FeedItem {
  categoryId: string;
  province: string;
  status: 'ACTIVE';
  price?: number | null;
  budgetMin?: number | null;
  budgetMax?: number | null;
  matchedReasons?: string[];
}

export interface PersonalProfile {
  id: string;
  displayName: string;
  schoolEmail: string;
  province: string | null;
  phoneNumber: string | null;
  verificationStatus: VerificationStatus;
  school?: string;
  major?: string;
  className?: string;
  cohort?: string;
  reputationScore?: number;
  createdAt?: string;
}

export interface ProfileUpdate {
  displayName: string;
  province: string;
  phoneNumber?: string | null;
}

export interface PreferencesUpdate {
  favoriteCategoryIds: string[];
  interestKeywords: string[];
}

export interface MarketplacePreferences extends PreferencesUpdate {
  updatedAt: string;
}

export interface VerificationState {
  status: VerificationStatus;
  reason?: string | null;
  submittedAt?: string;
}

export interface EvidenceFields {
  school: string;
  major: string;
  className: string;
  studentCode: string;
  cohort: string;
  province: string;
}

export interface AdminVerification {
  id: string;
  userId: string;
  status: VerificationStatus;
  schoolEmail: string;
  displayName: string;
  school: string | null;
  studentCode: string | null;
  submittedAt: string;
  reason: string | null;
  reviewedAt: string | null;
}

export interface AdminVerificationDetail extends AdminVerification {
  cardImageUrl: string | null;
}

export interface AdminUser {
  id: string;
  displayName: string;
  schoolEmail: string;
  role: AuthSession['user']['role'];
  verificationStatus: VerificationStatus;
  reputationScore: number;
  noResponseCount: number;
}

export interface AdminUserStatusUpdate {
  verificationStatus: 'APPROVED' | 'SUSPENDED';
  reason: string;
}

export interface ReputationEvent {
  id: string;
  sellerId: string;
  reportCycleKey: string;
  delta: number;
  beforeScore: number;
  afterScore: number;
  reason: string;
  createdAt: string;
}

export interface AdminAuditLog {
  id: string;
  actorType: 'USER' | 'SYSTEM';
  actorId?: string;
  action: string;
  targetType: string;
  targetId: string;
  details?: Record<string, unknown>;
  createdAt: string;
}

export interface AuditLogFilter {
  targetType: string;
  targetId: string;
}

export type VerificationFilter = VerificationStatus | 'ALL';

export type VerificationReview =
  { decision: 'APPROVED' } | { decision: 'REJECTED'; reason: string };

export const VERIFICATION_REASON_MAX_LENGTH = 500;

export const EVIDENCE_MAX_BYTES = 10 * 1024 * 1024;
export const EVIDENCE_IMAGE_TYPES = ['image/jpeg', 'image/jpg', 'image/png'];
