'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ApiError, type PaginatedResult } from '../../../services/api';
import { authApi, type AuthApi } from '../../auth/api';
import { useSession } from '../../auth/use-session';
import { marketplaceError } from '../../marketplace/api';
import type { Notification } from '../api';
import { MarketplaceShell } from '../../marketplace/components/marketplace-shell';
import styles from './notifications.module.css';

const dateTime = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh',
});

type NotificationLoad =
  | { kind: 'loading' }
  | { kind: 'ready'; result: PaginatedResult<Notification> }
  | { kind: 'error'; message: string };

function hasRelatedContent(item: Notification) {
  const reference = item.referenceType?.toUpperCase();
  if (reference === 'REPORT' || reference === 'POST') return Boolean(item.referenceId);
  return ['STUDENT_EVIDENCES', 'VERIFICATION', 'USER', 'REPUTATION_EVENT'].includes(reference ?? '');
}

function NotificationList({ client, unread }: { client: AuthApi; unread: boolean }) {
  const router = useRouter();
  const [load, setLoad] = useState<NotificationLoad>({ kind: 'loading' });
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [pendingId, setPendingId] = useState<string>();
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const action = useRef<AbortController | null>(null);

  useEffect(() => {
    const request = new AbortController();
    void client.listNotifications(page, unread, request.signal).then(
      (result) => {
        if (request.signal.aborted) return;
        const lastPage = Math.max(1, result.meta.totalPages);
        if (page > lastPage) {
          setPage(lastPage);
          return;
        }
        setLoad({ kind: 'ready', result });
      },
      (error: unknown) => {
        if (request.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) client.clearSession();
        setLoad({ kind: 'error', message: marketplaceError(error) });
      },
    );
    return () => request.abort();
  }, [client, page, unread, attempt]);

  useEffect(() => () => {
    action.current?.abort();
  }, []);

  useEffect(() => {
    return client.subscribeNotifications((incoming) => {
      if (unread && incoming.isRead) return;
      if (page !== 1) {
        setAttempt((value) => value + 1);
        return;
      }
      setLoad((current) => {
        if (current.kind !== 'ready') return current;
        const alreadyPresent = current.result.data.some(
          (item) => item.id.toLowerCase() === incoming.id.toLowerCase(),
        );
        if (alreadyPresent) return current;
        const nextTotal = current.result.meta.total + 1;
        const limit = current.result.meta.limit || 20;
        const nextData = [incoming, ...current.result.data].slice(0, limit);
        return {
          kind: 'ready',
          result: {
            data: nextData,
            meta: {
              ...current.result.meta,
              total: nextTotal,
              totalPages: Math.max(1, Math.ceil(nextTotal / limit)),
            },
          },
        };
      });
    });
  }, [client, page, unread]);

  function reload() {
    setLoad({ kind: 'loading' });
    setAttempt((value) => value + 1);
  }

  async function interact(item: Notification, open: boolean) {
    if (action.current) return;
    const request = new AbortController();
    action.current = request;
    setPendingId(item.id);
    setActionError('');
    setNotice('');
    try {
      if (!item.isRead) {
        await client.markNotificationRead(item.id, request.signal);
        if (request.signal.aborted) return;
        setNotice('Đã đánh dấu thông báo là đã đọc.');
        reload();
      }
      if (open) {
        const user = client.getSession()?.user;
        if (!user) return;
        const reference = item.referenceType?.toUpperCase();
        const id = encodeURIComponent(item.referenceId ?? '');
        let path: string | undefined;
        if (reference === 'REPORT' && id) {
          if (user.role === 'ADMIN') {
            path = `/admin/reports?reportId=${id}`;
          } else {
            const report = await client.getReport(item.referenceId!, request.signal);
            path = report.sellerId.toLowerCase() === user.id.toLowerCase()
              ? `/reports/${id}` : `/reports?reportId=${id}`;
          }
        } else if (reference === 'POST' && id) {
          path = `/posts/${id}`;
        } else if (reference === 'STUDENT_EVIDENCES' || reference === 'VERIFICATION') {
          path = user.role === 'ADMIN' ? '/admin/verifications' : '/verification';
        } else if (reference === 'USER') {
          path = user.role === 'ADMIN' ? '/admin/users' : '/verification';
        } else if (reference === 'REPUTATION_EVENT') {
          path = user.role === 'ADMIN' ? '/admin/reputation' : '/profile';
        }
        if (path && !request.signal.aborted) router.push(path);
      }
    } catch (error) {
      if (request.signal.aborted) return;
      if (error instanceof ApiError && error.status === 401) client.clearSession();
      setActionError(marketplaceError(error));
    } finally {
      if (action.current === request) action.current = null;
      if (!request.signal.aborted) setPendingId(undefined);
    }
  }

  const result = load.kind === 'ready' ? load.result : undefined;
  return (
    <div aria-busy={load.kind === 'loading'}>
      {notice && <p className={styles.feedback} role="status">{notice}</p>}
      {actionError && <p className={styles.feedback} role="alert">{actionError}</p>}
      {load.kind === 'loading' && <p className={styles.empty} role="status">Đang tải thông báo…</p>}
      {load.kind === 'error' && (
        <div className={styles.empty}>
          <p role="alert">{load.message}</p>
          <button className={styles.readButton} type="button" onClick={reload}>Thử lại</button>
        </div>
      )}
      {result && result.data.length === 0 && (
        <p className={styles.empty}>{unread ? 'Bạn đã đọc hết thông báo.' : 'Bạn chưa có thông báo nào.'}</p>
      )}
      {result && result.data.length > 0 && (
        <ul className={styles.list}>
          {result.data.map((item) => (
            <li key={item.id} data-unread={!item.isRead}>
              <div className={styles.itemHeading}>
                <h2>{item.title}</h2>
                <span>{item.isRead ? 'Đã đọc' : 'Chưa đọc'}</span>
              </div>
              <p className={styles.content}>{item.content}</p>
              <time dateTime={item.createdAt}>{dateTime.format(new Date(item.createdAt))}</time>
              <div className={styles.actions}>
                {!item.isRead && (
                  <button className={styles.readButton} type="button" disabled={!!pendingId}
                    onClick={() => void interact(item, false)}>
                    {pendingId === item.id ? 'Đang xử lý…' : 'Đánh dấu đã đọc'}
                  </button>
                )}
                {hasRelatedContent(item) && (
                  <button className={styles.readButton} type="button" disabled={!!pendingId}
                    onClick={() => void interact(item, true)}>Xem nội dung liên quan</button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {result && result.meta.totalPages > 1 && (
        <nav className={styles.pagination} aria-label="Phân trang thông báo">
          <button className={styles.readButton} type="button" disabled={page <= 1 || !!pendingId}
            onClick={() => { setLoad({ kind: 'loading' }); setPage(page - 1); }}>Trước</button>
          <span>Trang {result.meta.page} / {result.meta.totalPages}</span>
          <button className={styles.readButton} type="button" disabled={page >= result.meta.totalPages || !!pendingId}
            onClick={() => { setLoad({ kind: 'loading' }); setPage(page + 1); }}>Sau</button>
        </nav>
      )}
    </div>
  );
}

export function NotificationsPage({ client = authApi }: { client?: AuthApi }) {
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const session = useSession(client);

  return (
    <MarketplaceShell client={client} section="notifications" adminArea={session?.user.role === 'ADMIN'}>
      <div className={styles.page}>
        <h1>Thông báo</h1>
        <section className={styles.panel} aria-label="Danh sách thông báo">
          <div className={styles.toolbar}>
            <div className={styles.filters} role="group" aria-label="Lọc thông báo">
              <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
                Tất cả
              </button>
              <button type="button" aria-pressed={filter === 'unread'} onClick={() => setFilter('unread')}>
                Chưa đọc
              </button>
            </div>
          </div>
          {session && (client.mode === 'live' ? (
            <NotificationList key={`${session.accessToken}:${filter}`} client={client} unread={filter === 'unread'} />
          ) : <p className={styles.empty}>Thông báo cần kết nối máy chủ.</p>)}
        </section>
      </div>
    </MarketplaceShell>
  );
}
