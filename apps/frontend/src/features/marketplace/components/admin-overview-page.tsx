'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ApiError, type PageMeta } from '../../../services/api';
import { authApi, type AuthApi } from '../../auth/api';
import type { VerificationStatus } from '../../auth/types';
import { useSession } from '../../auth/use-session';
import { MarketplaceShell } from './marketplace-shell';
import styles from './admin-overview.module.css';

const accountStatuses = [
  { label: 'Đã xác thực', status: 'APPROVED', tone: 'approved' },
  { label: 'Chờ xác thực', status: 'PENDING', tone: 'pending' },
  { label: 'Từ chối', status: 'REJECTED', tone: 'rejected' },
  { label: 'Đã khóa', status: 'SUSPENDED', tone: 'suspended' },
] as const;

const number = new Intl.NumberFormat('vi-VN');

type OverviewCounts = {
  accounts?: { total: number; byStatus: Map<VerificationStatus, number> };
  pendingVerifications?: number;
  reports?: { underReview: number; withoutResponse: number };
  failed: string[];
};

function count({ meta }: { meta: PageMeta }) {
  return meta.total;
}

function displayCount(total: number | undefined) {
  return total === undefined ? '—' : number.format(total);
}

function OverviewMetrics({ client }: { client: AuthApi }) {
  const [counts, setCounts] = useState<OverviewCounts>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    const { signal } = request;
    const accountCounts = Promise.all([
      client.listAdminUsers('ALL', 1, signal, 1).then(count),
      Promise.all(accountStatuses.map(async ({ status }) => {
        const result = await client.listAdminUsers(status, 1, signal, 1);
        return [status, result.meta.total] as const;
      })),
    ]).then(([total, entries]) => ({ total, byStatus: new Map(entries) }));
    const pending = client.listLatestAdminVerifications('PENDING', signal).then((records) => records.length);
    const reportCounts = Promise.all([
      client.listAdminReports('UNDER_REVIEW', 1, signal, 1).then(count),
      client.listAdminReports('NO_RESPONSE', 1, signal, 1).then(count),
    ]).then(([underReview, withoutResponse]) => ({ underReview, withoutResponse }));

    void Promise.allSettled([accountCounts, pending, reportCounts]).then(([accounts, verifications, reports]) => {
      if (signal.aborted) return;
      const failed = [];
      for (const [label, group] of [
        ['tài khoản', accounts], ['hồ sơ chờ duyệt', verifications], ['báo cáo', reports],
      ] as const) {
        if (group.status === 'rejected') {
          if (group.reason instanceof ApiError && group.reason.status === 401) {
            client.clearSession();
            return;
          }
          failed.push(label);
        }
      }
      setCounts({
        accounts: accounts.status === 'fulfilled' ? accounts.value : undefined,
        pendingVerifications: verifications.status === 'fulfilled' ? verifications.value : undefined,
        reports: reports.status === 'fulfilled' ? reports.value : undefined,
        failed,
      });
    });
    return () => request.abort();
  }, [client, attempt]);

  const reports = counts?.reports;
  const metrics = [
    { label: 'Tổng tài khoản', total: counts?.accounts?.total, href: '/admin/users', tone: 'neutral' },
    { label: 'Hồ sơ chờ duyệt', total: counts?.pendingVerifications, href: '/admin/verifications', tone: 'pending' },
    {
      label: 'Báo cáo cần xử lý',
      total: reports && reports.underReview + reports.withoutResponse,
      href: '/admin/reports',
      tone: 'rejected',
    },
    { label: 'Tài khoản bị khóa', total: counts?.accounts?.byStatus.get('SUSPENDED'), href: '/admin/users', tone: 'suspended' },
  ];
  const queue = [
    {
      title: 'Xét duyệt hồ sơ sinh viên',
      detail: counts?.pendingVerifications === undefined
        ? undefined
        : `${displayCount(counts.pendingVerifications)} hồ sơ đang chờ kiểm tra`,
      href: '/admin/verifications',
      tone: 'pending',
    },
    {
      title: 'Xử lý báo cáo vi phạm',
      detail: reports && `${displayCount(reports.underReview)} đang xem xét · ${displayCount(reports.withoutResponse)} không phản hồi`,
      href: '/admin/reports',
      tone: 'rejected',
    },
  ];
  return (
    <div aria-busy={!counts}>
      {!counts && <p className={styles.feedback} role="status">Đang tải số liệu tổng quan…</p>}
      {counts && counts.failed.length > 0 && (
        <div className={styles.feedback}>
          <p role="alert">Chưa tải được số liệu về {counts.failed.join(', ')}.</p>
          <button
            type="button"
            className={styles.retry}
            onClick={() => {
              setCounts(undefined);
              setAttempt((current) => current + 1);
            }}
          >
            Thử lại
          </button>
        </div>
      )}
      <ul className={styles.metrics} aria-label="Số liệu tổng quan">
        {metrics.map(({ label, total, href, tone }) => (
          <li key={label}>
            <Link className={styles.metric} href={href} data-tone={tone}>
              <span className={styles.metricLabel}>
                <span className={styles.dot} aria-hidden="true" />
                {label}
              </span>
              <strong>{displayCount(total)}</strong>
              <span className={styles.arrow} aria-hidden="true">↗</span>
            </Link>
          </li>
        ))}
      </ul>
      <div className={styles.columns}>
        <section className={styles.panel} aria-labelledby="admin-queue-title">
          <header className={styles.panelHeader}>
            <h2 id="admin-queue-title">Việc cần xử lý</h2>
          </header>
          <ul className={styles.queue}>
            {queue.map(({ title, detail, href, tone }) => (
              <li key={title}>
                <Link href={href} data-tone={tone}>
                  <span className={styles.queueMarker} aria-hidden="true">
                    <span className={styles.dot} />
                  </span>
                  <span className={styles.queueText}>
                    <strong>{title}</strong>
                    {detail && <small>{detail}</small>}
                  </span>
                  <span className={styles.arrow} aria-hidden="true">›</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
        <section className={styles.panel} aria-labelledby="admin-account-status-title">
          <header className={styles.panelHeader}>
            <h2 id="admin-account-status-title">Trạng thái tài khoản</h2>
          </header>
          <dl className={styles.breakdown}>
            {accountStatuses.map(({ label, status, tone }) => (
              <div key={label} data-tone={tone}>
                <dt><span className={styles.dot} aria-hidden="true" />{label}</dt>
                <dd>{displayCount(counts?.accounts?.byStatus.get(status))}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    </div>
  );
}

export function AdminOverviewPage({ client = authApi }: { client?: AuthApi }) {
  const session = useSession(client);
  return (
    <MarketplaceShell client={client} adminArea>
      {session && (
        <div className={styles.overview}>
          <header className={styles.heading}>
            <div>
              <h1>Tổng quan</h1>
              <p>Theo dõi các công việc quản trị cần xử lý.</p>
            </div>
          </header>
          {session.user.role === 'ADMIN' ? (
            <OverviewMetrics client={client} key={session.accessToken} />
          ) : (
            <p role="alert">Bạn không có quyền truy cập khu vực quản trị.</p>
          )}
        </div>
      )}
    </MarketplaceShell>
  );
}
