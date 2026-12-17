export const reportReasonLabels = {
  STALE_SOLD_POST: 'Sản phẩm đã bán',
  MISLEADING_INFO: 'Thông tin sai lệch',
  INAPPROPRIATE_CONTENT: 'Nội dung không phù hợp',
  OTHER: 'Lý do khác',
};

export const reportStatusLabels = {
  SUBMITTED: 'Đã gửi',
  WAITING_SELLER_RESPONSE: 'Chờ người bán giải trình',
  UNDER_REVIEW: 'Đang xem xét',
  NO_RESPONSE: 'Người bán chưa phản hồi',
  RESOLVED: 'Đã xử lý',
  DISMISSED: 'Đã bác bỏ',
};

export type ReportReasonCode = keyof typeof reportReasonLabels;
export type ReportStatus = keyof typeof reportStatusLabels;

export type ReportDecision = Extract<ReportStatus, 'RESOLVED' | 'DISMISSED'>;

export interface ResolveReportInput {
  decision: ReportDecision;
  resolutionNote: string;
  earlyReviewReason?: string;
}

export interface CreateReportInput {
  postId: string;
  reasonCode: ReportReasonCode;
  description: string;
}

export const reportEvidenceMimeTypes = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;

export type ReportEvidenceMimeType = (typeof reportEvidenceMimeTypes)[number];

export interface ReportEvidenceItem {
  index: number;
  fileName: string;
  mimeType: ReportEvidenceMimeType;
  downloadUrl: string;
}

export interface Report extends CreateReportInput {
  id: string;
  buyerId: string;
  sellerId: string;
  status: ReportStatus;
  createdAt: string;
  responseDeadlineAt: string;
  sellerResponse?: string | null;
  sellerEvidences?: ReportEvidenceItem[];
  resolvedAt?: string;
  resolutionNote?: string | null;
}
