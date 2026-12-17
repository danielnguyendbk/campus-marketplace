export type ReportReasonCode =
  | 'STALE_SOLD_POST'
  | 'MISLEADING_INFO'
  | 'INAPPROPRIATE_CONTENT'
  | 'OTHER';

export type ReportStatus =
  | 'SUBMITTED'
  | 'WAITING_SELLER_RESPONSE'
  | 'UNDER_REVIEW'
  | 'RESOLVED'
  | 'DISMISSED'
  | 'NO_RESPONSE';

export type AdminReportDecisionValue = 'RESOLVED' | 'DISMISSED';

export interface AdminReportEvidenceDto {
  index: number;
  fileName: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  downloadUrl: string;
}

export interface AdminReportDto {
  id: string;
  postId: string;
  buyerId: string;
  sellerId: string;
  reasonCode: ReportReasonCode;
  description: string;
  status: ReportStatus;
  responseDeadlineAt: string;
  sellerResponse: string | null;
  createdAt: string;
  resolvedAt?: string;
  resolutionNote: string | null;
}

export interface AdminReportDetailDto extends AdminReportDto {
  sellerEvidences: AdminReportEvidenceDto[];
}

export interface AdminReportRow {
  id: string;
  buyer_id: string;
  seller_id: string;
  post_id: string;
  reason_code: ReportReasonCode;
  description: string;
  status: ReportStatus;
  response_deadline_at: Date | string;
  seller_response: string | null;
  seller_evidence_keys?: string[] | null;
  seller_responded_at: Date | string | null;
  resolved_by: string | null;
  resolution_note: string | null;
  is_early_reviewed: boolean;
  created_at: Date | string;
  resolved_at: Date | string | null;
}

