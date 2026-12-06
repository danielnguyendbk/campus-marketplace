import { PostStatus, PostType } from '../posts/posts.types';

export const REPORT_REASON_CODES = [
  'STALE_SOLD_POST',
  'MISLEADING_INFO',
  'INAPPROPRIATE_CONTENT',
  'OTHER',
] as const;

export type ReportReasonCode = (typeof REPORT_REASON_CODES)[number];

export const REPORT_STATUSES = [
  'SUBMITTED',
  'WAITING_SELLER_RESPONSE',
  'UNDER_REVIEW',
  'RESOLVED',
  'DISMISSED',
  'NO_RESPONSE',
] as const;

export type ReportStatus = (typeof REPORT_STATUSES)[number];

export const ACTIVE_REPORT_STATUSES: readonly ReportStatus[] = [
  'SUBMITTED',
  'WAITING_SELLER_RESPONSE',
  'UNDER_REVIEW',
] as const;

export type ReportInteractionEvidence = 'CHAT' | 'PHONE_REVEAL' | 'BOTH';

/**
 * OpenAPI v1.2 #/components/schemas/Report (additionalProperties: false).
 * Note: `resolvedAt` is NOT nullable in OpenAPI, so omit it when unresolved.
 */
export interface ReportDto {
  id: string;
  postId: string;
  buyerId: string;
  sellerId: string;
  reasonCode: ReportReasonCode;
  description: string;
  status: ReportStatus;
  responseDeadlineAt: string;
  sellerResponse?: string | null;
  createdAt: string;
  resolvedAt?: string;
  resolutionNote?: string | null;
}

export interface ReportRow {
  id: string;
  buyer_id: string;
  seller_id: string;
  post_id: string;
  reason_code: ReportReasonCode;
  description: string;
  status: ReportStatus;
  response_deadline_at: Date | string;
  seller_response: string | null;
  seller_evidence_keys?: string[];
  seller_responded_at: Date | string | null;
  resolved_by: string | null;
  resolution_note: string | null;
  is_early_reviewed: boolean;
  reputation_event_id: string | null;
  created_at: Date | string;
  resolved_at: Date | string | null;
}

export interface PostForReportRow {
  id: string;
  owner_id: string;
  post_type: PostType;
  title: string;
  status: PostStatus;
}

export interface InteractionEligibilityRow {
  has_valid_chat: boolean;
  has_phone_reveal: boolean;
}
