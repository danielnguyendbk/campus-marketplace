'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { ApiError, type PaginatedResult } from '../../../services/api';
import { authApi, type AuthApi } from '../../auth/api';
import { useSession } from '../../auth/use-session';
import {
  reportReasonLabels,
  reportStatusLabels,
  type Report,
  type ReportEvidenceItem,
  type ReportStatus,
} from '../../reports/types';
import { marketplaceError } from '../api';
import { MarketplaceShell } from './marketplace-shell';
import styles from './admin-reports.module.css';

const dateTime = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' });

type LoadState<T> =
  | { kind: 'loading' }
  | { kind: 'ready'; value: T }
  | { kind: 'error'; message: string };

function reportError(client: AuthApi, failure: unknown) {
  if (failure instanceof ApiError) {
    if (failure.status === 401) client.clearSession();
    if (failure.status === 404) return 'Không tìm thấy báo cáo này.';
  }
  return marketplaceError(failure);
}

function needsEarlyReason(report: Report) {
  return (
    report.status === 'SUBMITTED' ||
    (report.status === 'WAITING_SELLER_RESPONSE' && Date.parse(report.responseDeadlineAt) > Date.now())
  );
}

// Display-only props; kept exported for component-level preparation tests alongside SellerEvidenceSection.
type EvidenceFileView = {
  id: string;
  name: string;
  format: string;
  sizeBytes: number;
  canPreview: boolean;
};
type EvidenceView =
  | { kind: 'unavailable' | 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; files: readonly EvidenceFileView[] };
type EvidenceAction = 'view' | 'download';

function evidenceSize(bytes: number) {
  const divisor = bytes >= 1024 * 1024 ? 1024 * 1024 : bytes >= 1024 ? 1024 : 1;
  const unit = divisor === 1024 * 1024 ? 'MB' : divisor === 1024 ? 'KB' : 'B';
  return `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 }).format(bytes / divisor)} ${unit}`;
}

export function ReportEvidencePanel({
  state = { kind: 'unavailable' },
  onAction,
  onRetry,
}: {
  state?: EvidenceView;
  onAction?: (id: string, action: EvidenceAction, signal: AbortSignal) => Promise<void>;
  onRetry?: () => void;
}) {
  const titleId = useId();
  const request = useRef<AbortController | null>(null);
  const [pending, setPending] = useState<{ id: string; action: EvidenceAction }>();
  const [failure, setFailure] = useState<{ id: string; action: EvidenceAction; message: string; retry: boolean }>();

  useEffect(() => () => request.current?.abort(), []);

  async function perform(id: string, action: EvidenceAction) {
    if (!onAction || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending({ id, action });
    setFailure(undefined);
    try {
      await onAction(id, action, controller.signal);
    } catch (error: unknown) {
      if (controller.signal.aborted) return;
      const status = error instanceof ApiError ? error.status : undefined;
      const message = status === 401 ? 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'
        : status === 403 ? 'Bạn không có quyền truy cập tệp chứng cứ này.'
          : status === 404 ? 'Tệp chứng cứ không còn khả dụng.'
            : 'Không thể truy cập tệp chứng cứ. Vui lòng thử lại.';
      setFailure({ id, action, message, retry: ![401, 403, 404].includes(status ?? 0) });
    } finally {
      if (request.current === controller) {
        request.current = null;
        if (!controller.signal.aborted) setPending(undefined);
      }
    }
  }

  return (
    <section className={styles.evidence} aria-labelledby={titleId} aria-busy={state.kind === 'loading' || !!pending}>
      <h3 id={titleId}>Chứng cứ giải trình</h3>
      {state.kind === 'unavailable' && (
        <>
          <p role="status">Thông tin tệp chứng cứ chưa khả dụng.</p>
          <div className={styles.evidenceActions}>
            <button className={styles.outlineButton} type="button" disabled>Xem tệp</button>
            <button className={styles.outlineButton} type="button" disabled>Tải xuống</button>
          </div>
        </>
      )}
      {state.kind === 'loading' && <p role="status">Đang tải danh sách chứng cứ…</p>}
      {state.kind === 'error' && (
        <>
          <p role="alert">{state.message}</p>
          {onRetry && <button className={styles.outlineButton} type="button" onClick={onRetry}>Thử lại danh sách</button>}
        </>
      )}
      {state.kind === 'ready' && (state.files.length === 0 ? (
        <p>Người bán không đính kèm tệp chứng cứ.</p>
      ) : (
        <ul className={styles.evidenceList} aria-label="Tệp chứng cứ giải trình">
          {state.files.map((file) => (
            <li className={styles.evidenceItem} key={file.id}>
              <div className={styles.evidenceInfo}>
                <p className={styles.evidenceName}>{file.name}</p>
                <p>{file.format} · {evidenceSize(file.sizeBytes)}</p>
              </div>
              <div className={styles.evidenceActions}>
                <button className={styles.outlineButton} type="button" aria-label={`Xem tệp ${file.name}`}
                  disabled={!onAction || !file.canPreview || !!pending} onClick={() => void perform(file.id, 'view')}>
                  {pending?.id === file.id && pending.action === 'view' ? 'Đang mở…' : 'Xem'}
                </button>
                <button className={styles.outlineButton} type="button" aria-label={`Tải xuống ${file.name}`}
                  disabled={!onAction || !!pending} onClick={() => void perform(file.id, 'download')}>
                  {pending?.id === file.id && pending.action === 'download' ? 'Đang tải…' : 'Tải xuống'}
                </button>
              </div>
            </li>
          ))}
        </ul>
      ))}
      {pending && <p role="status">Đang xử lý tệp chứng cứ…</p>}
      {failure && (
        <div>
          <p role="alert">{failure.message}</p>
          {failure.retry && <button className={styles.outlineButton} type="button" disabled={!!pending}
            onClick={() => void perform(failure.id, failure.action)}>Thử lại tệp</button>}
        </div>
      )}
    </section>
  );
}

interface EvidencePreview {
  fileName: string;
  mimeType: ReportEvidenceItem['mimeType'];
  objectUrl: string;
}

function safeRevokeObjectUrl(objectUrl: string) {
  if (typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(objectUrl);
  }
}

function triggerBlobDownload(blob: Blob, fileName: string) {
  if (typeof URL.createObjectURL !== 'function') return;
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => safeRevokeObjectUrl(objectUrl), 1000);
}

function SellerEvidenceSection({
  client,
  reportId,
  evidences,
}: {
  client: AuthApi;
  reportId: string;
  evidences: ReportEvidenceItem[];
}) {
  const sectionTitleId = useId();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<EvidencePreview | null>(null);
  const activeRequest = useRef<AbortController>();
  const previewUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      activeRequest.current?.abort();
      if (previewUrlRef.current) {
        safeRevokeObjectUrl(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!preview) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        closePreview();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [preview]);

  function closePreview() {
    if (previewUrlRef.current) {
      safeRevokeObjectUrl(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreview(null);
  }

  async function handleAction(item: ReportEvidenceItem, mode: 'view' | 'download') {
    if (busyKey) return;
    const key = `${mode}:${item.index}`;
    const controller = new AbortController();
    activeRequest.current = controller;
    setBusyKey(key);
    setError(null);

    try {
      const targetUrl =
        mode === 'view'
          ? `${item.downloadUrl}${item.downloadUrl.includes('?') ? '&' : '?'}disposition=inline`
          : item.downloadUrl;
      const blob = await client.downloadAdminReportEvidence(
        reportId,
        item.index,
        targetUrl,
        controller.signal,
      );
      if (controller.signal.aborted) return;

      if (mode === 'download') {
        triggerBlobDownload(blob, item.fileName);
        return;
      }

      if (item.mimeType.startsWith('image/')) {
        if (previewUrlRef.current) {
          safeRevokeObjectUrl(previewUrlRef.current);
        }
        const objectUrl = URL.createObjectURL(blob);
        previewUrlRef.current = objectUrl;
        setPreview({
          fileName: item.fileName,
          mimeType: item.mimeType,
          objectUrl,
        });
        return;
      }

      const objectUrl = URL.createObjectURL(blob);
      const opened = window.open(objectUrl, '_blank', 'noopener,noreferrer');
      if (!opened) {
        triggerBlobDownload(blob, item.fileName);
      }
      window.setTimeout(() => safeRevokeObjectUrl(objectUrl), 60_000);
    } catch (failure: unknown) {
      if (controller.signal.aborted) return;
      setError(reportError(client, failure));
    } finally {
      activeRequest.current = undefined;
      setBusyKey(null);
    }
  }

  return (
    <section className={styles.evidenceSection} aria-labelledby={sectionTitleId}>
      <h3 id={sectionTitleId}>Chứng cứ của người bán</h3>
      {evidences.length === 0 ? (
        <p className={styles.evidenceEmpty}>Chưa có tệp chứng cứ đính kèm.</p>
      ) : (
        <ul className={styles.evidenceList} aria-label="Danh sách tệp chứng cứ của người bán">
          {evidences.map((item) => {
            const isImage = item.mimeType.startsWith('image/');
            const viewing = busyKey === `view:${item.index}`;
            const downloading = busyKey === `download:${item.index}`;
            return (
              <li key={`${item.index}:${item.fileName}`} className={styles.evidenceItem}>
                <div className={styles.evidenceMeta}>
                  <span className={styles.evidenceBadge}>{isImage ? 'Ảnh' : 'PDF'}</span>
                  <span className={styles.evidenceName}>{item.fileName}</span>
                </div>
                <div className={styles.evidenceActions}>
                  <button
                    className={styles.evidenceButton}
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() => void handleAction(item, 'view')}
                  >
                    {viewing ? 'Đang mở…' : 'Xem'}
                  </button>
                  <button
                    className={styles.evidenceButton}
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() => void handleAction(item, 'download')}
                  >
                    {downloading ? 'Đang tải…' : 'Tải xuống'}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {error && <p role="alert" className={styles.evidenceError}>{error}</p>}
      {preview && (
        <div
          className={styles.previewBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label={`Xem trước chứng cứ ${preview.fileName}`}
          onClick={(event) => {
            if (event.target === event.currentTarget) closePreview();
          }}
        >
          <div className={styles.previewCard}>
            <header className={styles.previewHeader}>
              <p className={styles.previewTitle}>{preview.fileName}</p>
              <div className={styles.previewActions}>
                <a
                  className={styles.evidenceButton}
                  href={preview.objectUrl}
                  download={preview.fileName}
                >
                  Tải xuống
                </a>
                <button
                  className={styles.primaryButton}
                  type="button"
                  onClick={closePreview}
                >
                  Đóng
                </button>
              </div>
            </header>
            <div className={styles.previewBody}>
              <img
                className={styles.previewImage}
                src={preview.objectUrl}
                alt={`Chứng cứ ${preview.fileName}`}
              />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function ReportDetails({
  client, reportId, refreshQueue, sending, setSending,
}: {
  client: AuthApi;
  reportId: string;
  refreshQueue: () => void;
  sending: boolean;
  setSending: (value: boolean) => void;
}) {
  const [detail, setDetail] = useState<LoadState<Report>>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string }>();
  const saveRequest = useRef<AbortController>();

  useEffect(() => {
    const request = new AbortController();
    void client.getAdminReport(reportId, request.signal).then(
      (value) => {
        if (!request.signal.aborted) setDetail({ kind: 'ready', value });
      },
      (failure: unknown) => {
        if (request.signal.aborted) return;
        setDetail({ kind: 'error', message: reportError(client, failure) });
      },
    );
    return () => request.abort();
  }, [client, reportId, attempt]);

  useEffect(() => () => saveRequest.current?.abort(), []);

  function reload() {
    setDetail({ kind: 'loading' });
    setAttempt((count) => count + 1);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>, report: Report) {
    event.preventDefault();
    if (saveRequest.current) return;
    const form = new FormData(event.currentTarget);
    const decision = form.get('decision');
    const resolutionNote = String(form.get('resolutionNote') ?? '').trim();
    const earlyReviewReason = String(form.get('earlyReviewReason') ?? '').trim();
    if (decision !== 'RESOLVED' && decision !== 'DISMISSED') {
      setMessage({ kind: 'error', text: 'Chọn quyết định xử lý hoặc bác bỏ báo cáo.' });
      return;
    }
    if (!resolutionNote || (needsEarlyReason(report) && !earlyReviewReason)) {
      setMessage({
        kind: 'error',
        text: !resolutionNote ? 'Nhập ghi chú xử lý.' : 'Nhập lý do xử lý trước hạn giải trình.',
      });
      return;
    }

    const request = new AbortController();
    saveRequest.current = request;
    setSending(true);
    setMessage(undefined);
    try {
      const value = await client.resolveAdminReport(
        report.id, { decision, resolutionNote, earlyReviewReason }, request.signal,
      );
      if (request.signal.aborted) return;
      setDetail({ kind: 'ready', value });
      setMessage({ kind: 'success', text: 'Đã lưu quyết định.' });
      refreshQueue();
    } catch (failure) {
      if (request.signal.aborted) return;
      setMessage({ kind: 'error', text: reportError(client, failure) });
      if (failure instanceof ApiError && failure.code === 'REPORT_ALREADY_RESOLVED') {
        reload();
        refreshQueue();
      }
    } finally {
      saveRequest.current = undefined;
      if (!request.signal.aborted) setSending(false);
    }
  }

  if (detail.kind === 'loading') return <div className={styles.detail}><p role="status">Đang tải chi tiết báo cáo…</p></div>;
  if (detail.kind === 'error') {
    return (
      <div className={styles.detail}>
        <p role="alert">{detail.message}</p>
        <button className={styles.outlineButton} type="button" onClick={reload}>Thử lại</button>
      </div>
    );
  }

  const report = detail.value;
  const resolved = report.status === 'RESOLVED' || report.status === 'DISMISSED';
  return (
    <div className={styles.detail}>
      <dl className={styles.metadata}>
        <div><dt>Trạng thái</dt><dd>{reportStatusLabels[report.status]}</dd></div>
        <div><dt>Hạn giải trình</dt><dd>{dateTime.format(new Date(report.responseDeadlineAt))}</dd></div>
        <div><dt>Tin đăng</dt><dd>{report.postId}</dd></div>
        <div><dt>Thời điểm gửi</dt><dd>{dateTime.format(new Date(report.createdAt))}</dd></div>
        <div><dt>Người báo cáo</dt><dd>{report.buyerId}</dd></div>
        <div><dt>Người bán</dt><dd>{report.sellerId}</dd></div>
      </dl>
      <div className={styles.description}>
        <h3>Nội dung báo cáo</h3>
        <p><strong>{reportReasonLabels[report.reasonCode]}</strong></p>
        <p>{report.description}</p>
      </div>
      <div className={styles.description}>
        <h3>Giải trình của người bán</h3>
        <p>{report.sellerResponse || 'Chưa có giải trình.'}</p>
      </div>
      <SellerEvidenceSection
        client={client}
        reportId={report.id}
        evidences={report.sellerEvidences ?? []}
      />
      {resolved ? (
        <div className={styles.description}>
          <h3>Ghi chú xử lý</h3>
          {report.resolvedAt && <p>{dateTime.format(new Date(report.resolvedAt))}</p>}
          <p>{report.resolutionNote || 'Chưa có ghi chú.'}</p>
        </div>
      ) : (
        <form onSubmit={(event) => void submit(event, report)} noValidate aria-busy={sending}>
          <fieldset className={styles.decisionForm} disabled={sending}>
            <legend>Quyết định</legend>
            <div className={styles.choices}>
              <label><input type="radio" name="decision" value="RESOLVED" required /> Xử lý</label>
              <label><input type="radio" name="decision" value="DISMISSED" required /> Bác bỏ</label>
            </div>
            <div className={styles.field}>
              <label htmlFor="report-resolution-note">Ghi chú xử lý</label>
              <textarea id="report-resolution-note" name="resolutionNote" rows={3} required />
            </div>
            {needsEarlyReason(report) && (
              <div className={styles.field}>
                <label htmlFor="report-early-reason">Lý do xử lý sớm</label>
                <textarea id="report-early-reason" name="earlyReviewReason" rows={2} required />
              </div>
            )}
            <button className={styles.primaryButton} type="submit">
              {sending ? 'Đang lưu…' : 'Lưu quyết định'}
            </button>
          </fieldset>
        </form>
      )}
      {message && <p role={message.kind === 'error' ? 'alert' : 'status'}>{message.text}</p>}
    </div>
  );
}

function ReportsWorkspace({ client, initialReportId }: { client: AuthApi; initialReportId?: string }) {
  const [queue, setQueue] = useState<LoadState<PaginatedResult<Report>>>({ kind: 'loading' });
  const [status, setStatus] = useState<ReportStatus | ''>('');
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState(initialReportId);
  const [attempt, setAttempt] = useState(0);
  const [sending, setSending] = useState(false);
  const detailTitleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const request = new AbortController();
    void client.listAdminReports(status, page, request.signal).then(
      (value) => {
        if (request.signal.aborted) return;
        const lastPage = Math.max(1, value.meta.totalPages);
        if (page > lastPage) {
          setPage(lastPage);
          return;
        }
        setQueue({ kind: 'ready', value });
      },
      (failure: unknown) => {
        if (request.signal.aborted) return;
        setQueue({ kind: 'error', message: reportError(client, failure) });
      },
    );
    return () => request.abort();
  }, [client, status, page, attempt]);

  function refreshQueue() {
    setQueue({ kind: 'loading' });
    setAttempt((count) => count + 1);
  }

  function changePage(nextPage: number) {
    setQueue({ kind: 'loading' });
    setPage(nextPage);
  }

  function selectReport(id: string) {
    setSelectedId(id);
    detailTitleRef.current?.focus();
  }

  const result = queue.kind === 'ready' ? queue.value : undefined;
  return (
    <div className={styles.columns}>
      <section className={styles.panel} aria-labelledby="report-list-title" aria-busy={queue.kind === 'loading'}>
        <header className={styles.panelHeader}>
          <h2 id="report-list-title">Hàng đợi báo cáo</h2>
          <label className={styles.filter}>
            Trạng thái
            <select
              value={status}
              onChange={(event) => {
                setStatus(event.currentTarget.value as ReportStatus | '');
                setQueue({ kind: 'loading' });
                setPage(1);
              }}
            >
              <option value="">Tất cả trạng thái</option>
              {Object.entries(reportStatusLabels).map(([status, label]) => (
                <option key={status} value={status}>{label}</option>
              ))}
            </select>
          </label>
        </header>
        <div className={styles.tableRegion}>
          <table className={styles.table} aria-labelledby="report-list-title">
            <thead>
              <tr>
                <th scope="col">Báo cáo</th>
                <th scope="col">Trạng thái</th>
                <th scope="col" className={styles.timeColumn}>Thời điểm gửi</th>
              </tr>
            </thead>
            <tbody>
              {result?.data.length ? result.data.map((report) => (
                <tr key={report.id} data-selected={selectedId === report.id}>
                  <td>
                    <button
                      className={styles.reportLink}
                      type="button"
                      onClick={() => selectReport(report.id)}
                      disabled={sending}
                      aria-pressed={selectedId === report.id}
                      aria-controls="report-detail"
                    >
                      {reportReasonLabels[report.reasonCode]}
                      <span>{report.description}</span>
                    </button>
                  </td>
                  <td>{reportStatusLabels[report.status]}</td>
                  <td className={styles.timeColumn}>{dateTime.format(new Date(report.createdAt))}</td>
                </tr>
              )) : (
                <tr>
                  <td colSpan={3} className={styles.empty}>
                    {queue.kind === 'loading' && <p role="status">Đang tải hàng đợi báo cáo…</p>}
                    {queue.kind === 'ready' && <p>Không có báo cáo phù hợp.</p>}
                    {queue.kind === 'error' && (
                      <>
                        <p role="alert">{queue.message}</p>
                        <button className={styles.outlineButton} type="button" onClick={refreshQueue}>Thử lại</button>
                      </>
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {result && result.meta.totalPages > 1 && (
          <nav className={styles.pagination} aria-label="Phân trang hàng đợi báo cáo">
            <button className={styles.outlineButton} type="button" disabled={page <= 1} onClick={() => changePage(page - 1)}>Trước</button>
            <span>Trang {result.meta.page} / {result.meta.totalPages}</span>
            <button className={styles.outlineButton} type="button" disabled={page >= result.meta.totalPages} onClick={() => changePage(page + 1)}>Sau</button>
          </nav>
        )}
      </section>
      <section className={styles.panel} id="report-detail" aria-labelledby="report-detail-title">
        <header className={styles.panelHeader}>
          <h2 id="report-detail-title" tabIndex={-1} ref={detailTitleRef}>Chi tiết báo cáo</h2>
          {!selectedId && <p>Chọn một báo cáo trong hàng đợi.</p>}
        </header>
        {selectedId && (
          <ReportDetails
            key={selectedId}
            client={client}
            reportId={selectedId}
            refreshQueue={refreshQueue}
            sending={sending}
            setSending={setSending}
          />
        )}
      </section>
    </div>
  );
}

export function AdminReportsPage({ client = authApi, initialReportId }: { client?: AuthApi; initialReportId?: string }) {
  const session = useSession(client);
  return (
    <MarketplaceShell client={client} adminArea>
      {session && (
        <div className={styles.workspace}>
          <header className={styles.heading}>
            <h1>Xử lý báo cáo</h1>
            <p>Rà soát nội dung báo cáo, giải trình và quyết định xử lý.</p>
          </header>
          {session.user.role === 'ADMIN' ? (
            <ReportsWorkspace key={`${session.accessToken}:${initialReportId ?? ''}`} client={client} initialReportId={initialReportId} />
          ) : (
            <p role="alert">Bạn không có quyền xử lý báo cáo.</p>
          )}
        </div>
      )}
    </MarketplaceShell>
  );
}
