'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ApiError } from '../../../services/api';
import { authApi, type AuthApi } from '../../auth/api';
import { canPublishMarketplacePosts } from '../../auth/types';
import { useSession } from '../../auth/use-session';
import { marketplaceError } from '../../marketplace/api';
import { MarketplaceShell } from '../../marketplace/components/marketplace-shell';
import { reportReasonLabels, reportStatusLabels, type Report } from '../types';
import styles from './reports.module.css';

type Load =
  | { kind: 'loading' }
  | { kind: 'forbidden' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; report: Report };

const responseLimit = 10_000;
const evidenceMaxFiles = 5;
const evidenceMaxBytes = 5 * 1024 * 1024;
const evidenceTypes = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const maxTimeoutMs = 2_147_483_647;
const reportTime = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Asia/Ho_Chi_Minh',
});

function SellerReportContent({
  client,
  reportId,
  sellerId,
}: {
  client: AuthApi;
  reportId: string;
  sellerId: string;
}) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [draft, setDraft] = useState('');
  const [evidenceFiles, setEvidenceFiles] = useState<File[]>([]);
  const [evidenceError, setEvidenceError] = useState('');
  const [invalidDraft, setInvalidDraft] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [serverBlocked, setServerBlocked] = useState(false);
  const [elapsedDeadline, setElapsedDeadline] = useState<number>();
  const responseId = useId();
  const responseInput = useRef<HTMLTextAreaElement>(null);
  const pending = useRef<AbortController | null>(null);
  const report = load.kind === 'ready' ? load.report : undefined;
  const waiting = report?.status === 'WAITING_SELLER_RESPONSE';
  const deadline = waiting ? Date.parse(report.responseDeadlineAt) : undefined;
  const expired = deadline !== undefined &&
    (elapsedDeadline === deadline || deadline <= Date.now());
  const canSend = waiting && !expired && !serverBlocked;

  useEffect(() => {
    const request = new AbortController();
    void client.getReport(reportId, request.signal).then(
      (result) => {
        if (request.signal.aborted) return;
        if (result.sellerId.toLowerCase() !== sellerId.toLowerCase()) {
          setLoad({ kind: 'forbidden' });
          return;
        }
        setLoad({ kind: 'ready', report: result });
        setServerBlocked(false);
      },
      (error: unknown) => {
        if (request.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) {
          client.clearSession();
          return;
        }
        if (error instanceof ApiError && error.status === 403) {
          setLoad({ kind: 'forbidden' });
          return;
        }
        setLoad({
          kind: 'error',
          message: error instanceof ApiError && error.status === 404
            ? 'Không tìm thấy báo cáo này.'
            : marketplaceError(error),
        });
      },
    );
    return () => request.abort();
  }, [attempt, client, reportId, sellerId]);

  useEffect(() => {
    return client.subscribeReportUpdates((event) => {
      if (event.reportId.toLowerCase() === reportId.toLowerCase()) {
        setAttempt((count) => count + 1);
      }
    });
  }, [client, reportId]);

  useEffect(() => () => pending.current?.abort(), []);

  useEffect(() => {
    if (deadline === undefined) return;
    const expiresAt = deadline;
    let timer: number | undefined;
    function checkDeadline() {
      window.clearTimeout(timer);
      const remaining = expiresAt - Date.now();
      if (remaining <= 0) {
        setElapsedDeadline(expiresAt);
      } else {
        timer = window.setTimeout(checkDeadline, Math.min(remaining, maxTimeoutMs));
      }
    }
    checkDeadline();
    document.addEventListener('visibilitychange', checkDeadline);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', checkDeadline);
    };
  }, [deadline]);

  function reload() {
    setSaveError('');
    setLoad({ kind: 'loading' });
    setAttempt((count) => count + 1);
  }

  function addEvidence(event: React.ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    if (!selected.length) return;
    const unique = new Map([...evidenceFiles, ...selected].map((file) => [evidenceKey(file), file]));
    const invalid = selected.find((file) => !evidenceTypes.includes(file.type));
    const badSize = selected.find((file) => file.size === 0 || file.size > evidenceMaxBytes);

    if (invalid) {
      setEvidenceError(`Tệp “${invalid.name}” cần có định dạng JPG, PNG, WebP hoặc PDF.`);
      return;
    }
    if (badSize) {
      setEvidenceError(`Tệp “${badSize.name}” phải có nội dung và không vượt quá 5 MB.`);
      return;
    }
    if (unique.size > evidenceMaxFiles) {
      setEvidenceError(`Bạn có thể gửi tối đa ${evidenceMaxFiles} tệp chứng cứ.`);
      return;
    }
    setEvidenceFiles([...unique.values()]);
    setEvidenceError('');
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSend || pending.current || deadline === undefined) return;
    if (Date.now() >= deadline) {
      setElapsedDeadline(deadline);
      return;
    }
    const response = draft.trim();
    if (!response || response.length > responseLimit) {
      setInvalidDraft(true);
      responseInput.current?.focus();
      return;
    }
    const request = new AbortController();
    pending.current = request;
    setSending(true);
    setSaveError('');
    try {
      const result = await client.submitSellerResponse(reportId, response, request.signal, evidenceFiles);
      if (request.signal.aborted) return;
      setLoad({ kind: 'ready', report: result });
      setDraft('');
      setEvidenceFiles([]);
      setEvidenceError('');
      setSent(true);
    } catch (error) {
      if (request.signal.aborted) return;
      let message = marketplaceError(error);
      if (error instanceof ApiError) {
        if (error.status === 401) {
          client.clearSession();
          return;
        }
        if (
          error.status === 403 ||
          error.code === 'INVALID_REPORT_STATUS' ||
          error.code === 'SELLER_RESPONSE_DEADLINE_EXCEEDED'
        ) {
          setServerBlocked(true);
        }
        if (error.code === 'INVALID_REPORT_STATUS') message = error.message;
        if (error.status === 413) message = 'Mỗi tệp chứng cứ chỉ được tối đa 5 MB.';
        if (error.status === 415) message = 'Kiểm tra định dạng thực của tệp. Hệ thống hỗ trợ JPG, PNG, WebP và PDF.';
      }
      setSaveError(message);
    } finally {
      if (pending.current === request) {
        pending.current = null;
        if (!request.signal.aborted) setSending(false);
      }
    }
  }

  return (
    <section className={styles.panel} aria-labelledby="seller-report-detail">
      <header className={styles.panelHeading}>
        <h2 id="seller-report-detail">Chi tiết báo cáo</h2>
        {report && (
          <span className={styles.status} data-status={report.status}>{reportStatusLabels[report.status]}</span>
        )}
      </header>
      <div className={styles.panelBody}>
        {load.kind === 'loading' && <p role="status">Đang tải báo cáo…</p>}
        {load.kind === 'forbidden' && <p role="alert">Chỉ người bán liên quan mới được mở màn giải trình.</p>}
        {load.kind === 'error' && (
          <div className={styles.feedback}>
            <p role="alert">{load.message}</p>
            <button type="button" className={styles.secondaryButton} onClick={reload}>
              Thử lại
            </button>
          </div>
        )}
        {report && (
          <>
            <dl className={styles.metadata}>
              <div><dt>Lý do</dt><dd>{reportReasonLabels[report.reasonCode]}</dd></div>
              <div>
                <dt>Hạn giải trình</dt>
                <dd>
                  <time dateTime={report.responseDeadlineAt}>
                    {reportTime.format(new Date(report.responseDeadlineAt))}
                  </time>
                </dd>
              </div>
            </dl>
            <dl className={styles.reportContent}>
              <div><dt>Nội dung báo cáo</dt><dd>{report.description}</dd></div>
              {report.sellerResponse && (
                <div><dt>Giải trình đã gửi</dt><dd>{report.sellerResponse}</dd></div>
              )}
              {report.resolutionNote && (
                <div><dt>Ghi chú xử lý</dt><dd>{report.resolutionNote}</dd></div>
              )}
            </dl>
            {sent && <p role="status">Đã gửi giải trình.</p>}
            {expired && !serverBlocked && <p role="status">Đã hết hạn giải trình.</p>}
            {saveError && <p className={styles.error} role="alert">{saveError}</p>}
            {serverBlocked && (
              <div className={styles.feedback}>
                <button type="button" className={styles.secondaryButton} onClick={reload}>
                  Tải lại báo cáo
                </button>
              </div>
            )}
            {(canSend || (draft && !report.sellerResponse)) && (
              <form className={styles.form} onSubmit={submit} noValidate aria-busy={sending}>
                <label htmlFor={responseId}>Nội dung giải trình</label>
                <textarea
                  ref={responseInput}
                  id={responseId}
                  rows={5}
                  required
                  maxLength={responseLimit}
                  value={draft}
                  readOnly={!canSend || sending}
                  aria-invalid={invalidDraft}
                  aria-describedby={invalidDraft ? responseId + '-error' : undefined}
                  onChange={(event) => {
                    setDraft(event.currentTarget.value);
                    if (invalidDraft) setInvalidDraft(false);
                  }}
                />
                {invalidDraft && (
                  <p id={responseId + '-error'} className={styles.error} role="alert">
                    Vui lòng nhập nội dung giải trình từ 1 đến 10.000 ký tự.
                  </p>
                )}
                {canSend && (
                  <>
                    <fieldset className={styles.evidencePicker} disabled={sending}>
                      <legend>Tệp chứng cứ</legend>
                      <label htmlFor={responseId + '-files'}>Chọn tệp chứng cứ</label>
                      <input
                        id={responseId + '-files'}
                        type="file"
                        multiple
                        accept={evidenceTypes.join(',')}
                        aria-invalid={Boolean(evidenceError)}
                        aria-describedby={
                          evidenceError ? responseId + '-files-note ' + responseId + '-files-error' : responseId + '-files-note'
                        }
                        onChange={addEvidence}
                      />
                      {evidenceFiles.length > 0 && (
                        <ul aria-label="Tệp chứng cứ đã chọn">
                          {evidenceFiles.map((file) => (
                            <li key={evidenceKey(file)}>
                              <span>{file.name}</span>
                              <button
                                type="button"
                                className={styles.secondaryButton}
                                aria-label={`Bỏ tệp ${file.name}`}
                                onClick={() => {
                                  setEvidenceFiles((current) => current.filter((item) => item !== file));
                                  setEvidenceError('');
                                }}
                              >
                                Bỏ tệp
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                      <p id={responseId + '-files-note'}>
                        JPG, PNG, WebP hoặc PDF. Tối đa 5 tệp, 5 MB mỗi tệp.
                      </p>
                      {evidenceError && (
                        <p id={responseId + '-files-error'} className={styles.error} role="alert">{evidenceError}</p>
                      )}
                    </fieldset>
                    <div className={styles.dialogActions}>
                      <button
                        type="submit"
                        className={styles.primaryButton}
                        disabled={sending}
                      >
                        {sending ? 'Đang gửi…' : 'Gửi giải trình'}
                      </button>
                    </div>
                  </>
                )}
              </form>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function evidenceKey(file: File) {
  return JSON.stringify([file.name, file.size, file.lastModified]);
}

export function SellerReportPage({ reportId, client = authApi }: { reportId: string; client?: AuthApi }) {
  const session = useSession(client);
  const router = useRouter();
  const returnTo = `/reports/${encodeURIComponent(reportId)}`;
  const loginPath = `/login?${new URLSearchParams({ returnTo })}`;

  useEffect(() => {
    if (!session) router.replace(loginPath);
  }, [loginPath, router, session]);

  if (!session) {
    return (
      <main className={styles.workspace}>
        <div className={styles.panelBody}>
          <p role="status">Đang chuyển đến trang đăng nhập…</p>
          <Link href={loginPath}>Đăng nhập để giải trình</Link>
        </div>
      </main>
    );
  }

  return (
    <MarketplaceShell client={client}>
      <div className={styles.workspace}>
        <header className={styles.pageHeading}>
          <h1>Giải trình báo cáo</h1>
        </header>
        {!canPublishMarketplacePosts(session.user) ? (
          <p role="alert">Chức năng này dành cho tài khoản sinh viên đã xác thực.</p>
        ) : client.mode === 'live' ? (
          <SellerReportContent
            key={session.user.id + ':' + reportId}
            client={client}
            reportId={reportId}
            sellerId={session.user.id}
          />
        ) : (
          <p role="status">Giải trình báo cáo cần kết nối API.</p>
        )}
      </div>
    </MarketplaceShell>
  );
}
