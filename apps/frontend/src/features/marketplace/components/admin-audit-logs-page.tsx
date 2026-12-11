'use client';

import React, { useEffect, useState } from 'react';
import { ApiError, type PaginatedResult } from '../../../services/api';
import { authApi, type AuthApi } from '../../auth/api';
import { useSession } from '../../auth/use-session';
import { marketplaceError } from '../api';
import type { AdminAuditLog, AuditLogFilter } from '../types';
import { MarketplaceShell } from './marketplace-shell';
import styles from './admin-reputation.module.css';
import auditStyles from './admin-audit-logs.module.css';

const dateTime = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh',
});
const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const emptyFilter: AuditLogFilter = { targetType: '', targetId: '' };
type AuditLoad =
  | { kind: 'loading' }
  | { kind: 'ready'; result: PaginatedResult<AdminAuditLog> }
  | { kind: 'error'; message: string };

function AuditHistory({ client }: { client: AuthApi }) {
  const [load, setLoad] = useState<AuditLoad>({ kind: 'loading' });
  const [draft, setDraft] = useState(emptyFilter);
  const [filter, setFilter] = useState(emptyFilter);
  const [invalidId, setInvalidId] = useState(false);
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    void client.listAuditLogs(filter, page, request.signal).then(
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
  }, [client, filter, page, attempt]);

  function reload() {
    setLoad({ kind: 'loading' });
    setAttempt((value) => value + 1);
  }

  function applyFilter(value: AuditLogFilter) {
    const targetId = value.targetId.trim().toLowerCase();
    if (targetId && !uuidV4.test(targetId)) {
      setInvalidId(true);
      return;
    }
    setInvalidId(false);
    setFilter({ targetType: value.targetType.trim(), targetId });
    setPage(1);
    reload();
  }

  const result = load.kind === 'ready' ? load.result : undefined;
  return (
    <section className={styles.panel} aria-label="Tra cứu nhật ký kiểm toán">
      <form className={styles.filters} onSubmit={(event) => {
        event.preventDefault();
        applyFilter(draft);
      }}>
        <label className={styles.sellerFilter}>
          Loại đối tượng
          <input value={draft.targetType} placeholder="Ví dụ REPORT, USER, POST"
            onChange={(event) => setDraft({ ...draft, targetType: event.currentTarget.value })} />
        </label>
        <label className={styles.sellerFilter}>
          Mã đối tượng
          <input value={draft.targetId} placeholder="UUID của đối tượng" aria-invalid={invalidId}
            aria-describedby={invalidId ? 'audit-target-error' : undefined}
            onChange={(event) => {
              setDraft({ ...draft, targetId: event.currentTarget.value });
              setInvalidId(false);
            }} />
        </label>
        <button className={styles.primaryButton} type="submit">Lọc</button>
        <button className={styles.button} type="button" onClick={() => {
          setDraft(emptyFilter);
          applyFilter(emptyFilter);
        }}>Bỏ lọc</button>
        {invalidId && <p id="audit-target-error" className={styles.filterError} role="alert">Nhập mã đối tượng theo định dạng UUID v4.</p>}
      </form>
      <div className={styles.results} aria-busy={load.kind === 'loading'}>
        {load.kind === 'loading' && <p className={styles.feedback} role="status">Đang tải nhật ký kiểm toán…</p>}
        {load.kind === 'error' && <div className={styles.feedback}>
          <p role="alert">{load.message}</p>
          <button className={styles.button} type="button" onClick={reload}>Thử lại</button>
        </div>}
        {result && result.data.length === 0 && <p className={styles.feedback}>Chưa có nhật ký phù hợp.</p>}
        {result && result.data.length > 0 && (
          <div className={styles.tableRegion} role="region" aria-label="Bảng nhật ký kiểm toán" tabIndex={0}>
            <table className={styles.table}>
              <thead><tr>
                <th scope="col">Thời điểm</th><th scope="col">Người thực hiện</th>
                <th scope="col">Thao tác</th><th scope="col">Đối tượng</th><th scope="col">Thông tin</th>
              </tr></thead>
              <tbody>{result.data.map((entry) => (
                <tr key={entry.id}>
                  <td><time dateTime={entry.createdAt}>{dateTime.format(new Date(entry.createdAt))}</time></td>
                  <td>{entry.actorType === 'SYSTEM' ? 'Hệ thống' : entry.actorId || 'Người dùng'}</td>
                  <td>{entry.action}</td>
                  <td>{entry.targetType}<br /><code>{entry.targetId}</code></td>
                  <td>{entry.details && Object.keys(entry.details).length > 0 ? (
                    <details className={auditStyles.details}>
                      <summary>Xem chi tiết thao tác</summary>
                      <pre>{JSON.stringify(entry.details, null, 2)}</pre>
                    </details>
                  ) : '—'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
        {result && result.meta.totalPages > 1 && (
          <nav className={styles.pagination} aria-label="Phân trang nhật ký">
            <button className={styles.button} type="button" disabled={page <= 1}
              onClick={() => { setLoad({ kind: 'loading' }); setPage(page - 1); }}>Trước</button>
            <span>Trang {result.meta.page} / {result.meta.totalPages}</span>
            <button className={styles.button} type="button" disabled={page >= result.meta.totalPages}
              onClick={() => { setLoad({ kind: 'loading' }); setPage(page + 1); }}>Sau</button>
          </nav>
        )}
      </div>
    </section>
  );
}

export function AdminAuditLogsPage({ client = authApi }: { client?: AuthApi }) {
  const session = useSession(client);
  return (
    <MarketplaceShell client={client} adminArea>
      {session && <div className={`${styles.page} ${auditStyles.page}`}>
        <header className={styles.heading}><h1>Nhật ký kiểm toán</h1></header>
        {session.user.role !== 'ADMIN' ? <p role="alert">Bạn không có quyền xem nhật ký kiểm toán.</p>
          : client.mode === 'live' ? <AuditHistory client={client} key={session.accessToken} />
            : <p role="status">Nhật ký kiểm toán cần kết nối máy chủ.</p>}
      </div>}
    </MarketplaceShell>
  );
}
