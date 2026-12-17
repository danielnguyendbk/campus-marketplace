'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ApiError, type PaginatedResult } from '../../../services/api';
import { authApi, type AuthApi } from '../../auth/api';
import { canPublishMarketplacePosts } from '../../auth/types';
import { useSession } from '../../auth/use-session';
import { marketplaceError } from '../../marketplace/api';
import { MarketplaceShell } from '../../marketplace/components/marketplace-shell';
import { reportReasonLabels, reportStatusLabels, type Report } from '../types';
import styles from './reports.module.css';

type Load<T> =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; data: T };

const pageSize = 10;
const reportTime = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Asia/Ho_Chi_Minh',
});

function timeLabel(value: string) {
  return <time dateTime={value}>{reportTime.format(new Date(value))}</time>;
}

function ReportStatus({ status }: { status: Report['status'] }) {
  return <span className={styles.status} data-status={status}>{reportStatusLabels[status]}</span>;
}

function ReportDetail({ client, id, userId }: { client: AuthApi; id: string; userId: string }) {
  const [load, setLoad] = useState<Load<Report>>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    void client.getReport(id, request.signal).then(
      (data) => {
        if (!request.signal.aborted) setLoad({ kind: 'ready', data });
      },
      (error: unknown) => {
        if (request.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) client.clearSession();
        setLoad({ kind: 'error', message: marketplaceError(error) });
      },
    );
    return () => request.abort();
  }, [attempt, client, id]);

  useEffect(() => {
    return client.subscribeReportUpdates((event) => {
      if (event.reportId.toLowerCase() === id.toLowerCase()) {
        setAttempt((count) => count + 1);
      }
    });
  }, [client, id]);

  return (
    <section className={styles.panel} aria-labelledby="buyer-report-detail">
      <header className={styles.panelHeading}>
        <h2 id="buyer-report-detail" tabIndex={-1}>Chi tiết báo cáo</h2>
        {load.kind === 'ready' && <ReportStatus status={load.data.status} />}
      </header>
      <div className={styles.panelBody}>
        {load.kind === 'loading' && <p role="status">Đang tải chi tiết báo cáo…</p>}
        {load.kind === 'error' && (
          <div className={styles.feedback}>
            <p role="alert">{load.message}</p>
            <button className={styles.secondaryButton} type="button" onClick={() => {
              setLoad({ kind: 'loading' });
              setAttempt((count) => count + 1);
            }}>
              Thử lại chi tiết
            </button>
          </div>
        )}
        {load.kind === 'ready' && (
          <>
            <dl className={styles.metadata}>
              <div>
                <dt>Lý do</dt>
                <dd>{reportReasonLabels[load.data.reasonCode]}</dd>
              </div>
              <div>
                <dt>Thời điểm gửi</dt>
                <dd>{timeLabel(load.data.createdAt)}</dd>
              </div>
              <div>
                <dt>Hạn người bán giải trình</dt>
                <dd>{timeLabel(load.data.responseDeadlineAt)}</dd>
              </div>
              {load.data.resolvedAt && (
                <div>
                  <dt>Thời điểm xử lý</dt>
                  <dd>{timeLabel(load.data.resolvedAt)}</dd>
                </div>
              )}
            </dl>
            <dl className={styles.reportContent}>
              <div>
                <dt>Nội dung báo cáo</dt>
                <dd>{load.data.description}</dd>
              </div>
              {load.data.sellerResponse && (
                <div>
                  <dt>Giải trình của người bán</dt>
                  <dd>{load.data.sellerResponse}</dd>
                </div>
              )}
              {load.data.resolutionNote && (
                <div>
                  <dt>Ghi chú xử lý</dt>
                  <dd>{load.data.resolutionNote}</dd>
                </div>
              )}
            </dl>
            {load.data.sellerId.toLowerCase() === userId.toLowerCase() && (
              <Link href={`/reports/${encodeURIComponent(load.data.id)}`}>
                {load.data.status === 'WAITING_SELLER_RESPONSE' ? 'Giải trình báo cáo' : 'Xem giải trình'}
              </Link>
            )}
            <Link href={`/posts/${encodeURIComponent(load.data.postId)}`}>Xem tin liên quan</Link>
          </>
        )}
      </div>
    </section>
  );
}

function ReportsList({ client, userId, initialReportId }: {
  client: AuthApi;
  userId: string;
  initialReportId?: string;
}) {
  const [load, setLoad] = useState<Load<PaginatedResult<Report>>>({ kind: 'loading' });
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [selectedId, setSelectedId] = useState(initialReportId);

  useEffect(() => {
    const request = new AbortController();
    void client.listMyReports(page, request.signal, pageSize).then(
      (data) => {
        if (!request.signal.aborted) setLoad({ kind: 'ready', data });
      },
      (error: unknown) => {
        if (request.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) client.clearSession();
        setLoad({ kind: 'error', message: marketplaceError(error) });
      },
    );
    return () => request.abort();
  }, [attempt, client, page]);

  useEffect(() => {
    return client.subscribeReportUpdates(() => {
      setAttempt((count) => count + 1);
    });
  }, [client]);

  function changePage(nextPage: number) {
    setSelectedId(undefined);
    setLoad({ kind: 'loading' });
    setPage(nextPage);
  }

  const data = load.kind === 'ready' ? load.data : undefined;
  const currentPage = data?.meta.page ?? page;

  return (
    <div className={styles.columns}>
      <section className={styles.panel} aria-labelledby="buyer-reports-list">
        <header className={styles.panelHeading}>
          <h2 id="buyer-reports-list">Danh sách báo cáo</h2>
          {data && <span>{data.meta.total} báo cáo</span>}
        </header>
        {load.kind === 'loading' && (
          <p className={styles.panelBody} role="status">Đang tải danh sách báo cáo…</p>
        )}
        {load.kind === 'error' && (
          <div className={`${styles.panelBody} ${styles.feedback}`}>
            <p role="alert">{load.message}</p>
            <button className={styles.secondaryButton} type="button" onClick={() => {
              setLoad({ kind: 'loading' });
              setAttempt((count) => count + 1);
            }}>
              Thử lại danh sách
            </button>
          </div>
        )}
        {data && data.data.length > 0 && (
          <ul className={styles.list}>
            {data.data.map((report) => (
              <li key={report.id}>
                <button
                  className={styles.listButton}
                  type="button"
                  aria-pressed={selectedId === report.id}
                  onClick={() => {
                    setSelectedId(report.id);
                    window.requestAnimationFrame(() => {
                      const heading = document.getElementById('buyer-report-detail');
                      heading?.focus();
                      heading?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
                    });
                  }}
                >
                  <span className={styles.listTitle}>
                    <strong>{reportReasonLabels[report.reasonCode]}</strong>
                    <span className={styles.relationship}>
                      {report.sellerId.toLowerCase() === userId.toLowerCase()
                        ? 'Báo cáo nhắm vào bạn' : 'Bạn đã gửi'}
                    </span>
                    {timeLabel(report.createdAt)}
                  </span>
                  <ReportStatus status={report.status} />
                </button>
              </li>
            ))}
          </ul>
        )}
        {data && data.data.length === 0 && <p className={styles.panelBody}>Bạn chưa có báo cáo nào.</p>}
        {data && data.meta.totalPages > 1 && (
          <nav className={styles.pagination} aria-label="Phân trang báo cáo">
            <button className={styles.secondaryButton} type="button" disabled={currentPage <= 1}
              onClick={() => changePage(currentPage - 1)}>
              Trang trước
            </button>
            <span>Trang {currentPage}/{data.meta.totalPages}</span>
            <button className={styles.secondaryButton} type="button" disabled={currentPage >= data.meta.totalPages}
              onClick={() => changePage(currentPage + 1)}>
              Trang sau
            </button>
          </nav>
        )}
      </section>
      {selectedId && <ReportDetail key={selectedId} client={client} id={selectedId} userId={userId} />}
    </div>
  );
}

export function MyReportsPage({ client = authApi, initialReportId }: { client?: AuthApi; initialReportId?: string }) {
  const session = useSession(client);
  return (
    <MarketplaceShell client={client} section="reports">
      {session && (
        <div className={styles.workspace}>
          <header className={styles.pageHeading}>
            <h1>Báo cáo của tôi</h1>
            <p>Theo dõi báo cáo đã gửi và phản hồi báo cáo nhắm vào bạn.</p>
          </header>
          {!canPublishMarketplacePosts(session.user) ? (
            <p role="alert">Chức năng này dành cho tài khoản sinh viên đã xác thực.</p>
          ) : client.mode === 'live' ? (
            <ReportsList key={`${session.accessToken}:${initialReportId ?? ''}`} client={client}
              userId={session.user.id} initialReportId={initialReportId} />
          ) : (
            <p role="status">Báo cáo của tôi cần kết nối API.</p>
          )}
        </div>
      )}
    </MarketplaceShell>
  );
}
