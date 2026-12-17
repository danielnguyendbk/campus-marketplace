import { ApiError, type ApiClient } from '../../services/api';
import {
  reportEvidenceMimeTypes,
  reportReasonLabels,
  reportStatusLabels,
  type CreateReportInput,
  type Report,
  type ReportEvidenceItem,
  type ReportEvidenceMimeType,
  type ReportReasonCode,
  type ReportStatus,
  type ResolveReportInput,
} from './types';

const evidenceDownloadTypes = [...reportEvidenceMimeTypes, 'application/octet-stream'] as const;

function invalidReport() {
  return new ApiError('Invalid report response', 200, 'INVALID_RESPONSE_DATA');
}

function isDate(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function isReasonCode(value: unknown): value is ReportReasonCode {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(reportReasonLabels, value);
}

function isStatus(value: unknown): value is ReportStatus {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(reportStatusLabels, value);
}

function isEvidenceMimeType(value: unknown): value is ReportEvidenceMimeType {
  return typeof value === 'string' && (reportEvidenceMimeTypes as readonly string[]).includes(value);
}

function readEvidenceItem(value: unknown): ReportEvidenceItem {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalidReport();
  const { index, fileName, mimeType, downloadUrl } = value as Record<string, unknown>;
  if (
    typeof index !== 'number' ||
    !Number.isInteger(index) ||
    index < 0 ||
    typeof fileName !== 'string' ||
    !fileName.trim() ||
    !isEvidenceMimeType(mimeType) ||
    typeof downloadUrl !== 'string' ||
    !downloadUrl.trim()
  ) {
    throw invalidReport();
  }
  return { index, fileName, mimeType, downloadUrl };
}

function readReport(value: unknown): Report {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalidReport();
  const {
    id, postId, buyerId, sellerId, reasonCode, description, status, createdAt,
    responseDeadlineAt, sellerResponse, sellerEvidences, resolvedAt, resolutionNote,
  } = value as Record<string, unknown>;
  if (
    typeof id !== 'string' || !id ||
    typeof postId !== 'string' || !postId ||
    typeof buyerId !== 'string' || !buyerId ||
    typeof sellerId !== 'string' || !sellerId ||
    !isReasonCode(reasonCode) ||
    typeof description !== 'string' ||
    !isStatus(status) ||
    !isDate(createdAt) ||
    !isDate(responseDeadlineAt) ||
    (sellerResponse != null && typeof sellerResponse !== 'string') ||
    (sellerEvidences !== undefined && !Array.isArray(sellerEvidences)) ||
    (resolvedAt !== undefined && !isDate(resolvedAt)) ||
    (resolutionNote != null && typeof resolutionNote !== 'string')
  ) {
    throw invalidReport();
  }
  const parsedEvidences = sellerEvidences === undefined
    ? undefined
    : sellerEvidences.map(readEvidenceItem);
  return {
    id, postId, buyerId, sellerId, reasonCode, description, status, createdAt,
    responseDeadlineAt, sellerResponse,
    ...(parsedEvidences !== undefined ? { sellerEvidences: parsedEvidences } : {}),
    resolvedAt, resolutionNote,
  };
}

function reportPath(id: string) {
  return `/reports/${encodeURIComponent(id)}`;
}

const adminReportsPath = '/admin/reports';

function adminReportPath(id: string) {
  return `${adminReportsPath}/${encodeURIComponent(id)}`;
}

export function createReportsApi(client: ApiClient) {
  return {
    async listAdminReports(status: ReportStatus | '', page: number, signal?: AbortSignal, limit = 20) {
      const query = new URLSearchParams({ page: String(page), limit: String(limit) });
      if (status) query.set('status', status);
      const result = await client.requestPaginated<unknown>(`${adminReportsPath}?${query}`, {
        method: 'GET',
        cache: 'no-store',
        signal,
      });
      return { ...result, data: result.data.map(readReport) };
    },
    async getAdminReport(id: string, signal?: AbortSignal) {
      const result = readReport(
        await client.request<unknown>(adminReportPath(id), { method: 'GET', cache: 'no-store', signal }),
      );
      if (result.id.toLowerCase() !== id.toLowerCase()) throw invalidReport();
      return result;
    },
    downloadAdminReportEvidence(
      id: string,
      index: number,
      downloadUrl?: string | null,
      signal?: AbortSignal,
    ): Promise<Blob> {
      const endpoint = `${adminReportPath(id)}/evidences/${encodeURIComponent(String(index))}`;
      return client.requestPrivateAttachment(
        downloadUrl,
        endpoint,
        evidenceDownloadTypes,
        signal,
      );
    },
    async resolveAdminReport(
      id: string,
      { decision, resolutionNote, earlyReviewReason }: ResolveReportInput,
      signal?: AbortSignal,
    ) {
      const result = readReport(
        await client.request<unknown>(adminReportPath(id), {
          method: 'PATCH',
          body: JSON.stringify({
            decision,
            resolutionNote: resolutionNote.trim(),
            earlyReviewReason: earlyReviewReason?.trim() || undefined,
          }),
          signal,
        }),
      );
      if (result.id.toLowerCase() !== id.toLowerCase() || result.status !== decision) throw invalidReport();
      return result;
    },
    async createReport({ postId, reasonCode, description }: CreateReportInput, signal?: AbortSignal) {
      const result = readReport(
        await client.request<unknown>('/reports', {
          method: 'POST',
          body: JSON.stringify({ postId, reasonCode, description: description.trim() }),
          signal,
        }),
      );
      if (result.postId.toLowerCase() !== postId.toLowerCase()) throw invalidReport();
      return result;
    },
    async listMyReports(page: number, signal?: AbortSignal, limit = 20) {
      const query = new URLSearchParams({ page: String(page), limit: String(limit) });
      const result = await client.requestPaginated<unknown>(`/me/reports?${query}`, {
        method: 'GET',
        cache: 'no-store',
        signal,
      });
      return { ...result, data: result.data.map(readReport) };
    },
    async getReport(id: string, signal?: AbortSignal) {
      const result = readReport(
        await client.request<unknown>(reportPath(id), {
          method: 'GET',
          cache: 'no-store',
          signal,
        }),
      );
      if (result.id.toLowerCase() !== id.toLowerCase()) throw invalidReport();
      return result;
    },
    async submitSellerResponse(
      id: string,
      response: string,
      signal?: AbortSignal,
      evidenceFiles: readonly File[] = [],
    ) {
      let body: FormData | string;
      if (evidenceFiles.length) {
        body = new FormData();
        body.set('response', response.trim());
        for (const file of evidenceFiles) body.append('evidences', file);
      } else {
        body = JSON.stringify({ response: response.trim() });
      }
      const result = readReport(
        await client.request<unknown>(`${reportPath(id)}/seller-response`, {
          method: 'POST',
          body,
          signal,
        }),
      );
      if (
        result.id.toLowerCase() !== id.toLowerCase() ||
        result.status !== 'UNDER_REVIEW' ||
        !result.sellerResponse
      ) {
        throw invalidReport();
      }
      return result;
    },
  };
}
