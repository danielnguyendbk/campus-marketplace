'use client';

import React, { useEffect, useState } from 'react';
import { ApiError, type PaginatedResult } from '../../../services/api';
import { authApi, type AuthApi } from '../../auth/api';
import { useSession } from '../../auth/use-session';
import { marketplaceError } from '../api';
import type { ReputationEvent } from '../types';
import { MarketplaceShell } from './marketplace-shell';
import styles from './admin-reputation.module.css';

const dateTime = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh',
});
const score = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 2 });
const scoreChange = new Intl.NumberFormat('vi-VN', {
  signDisplay: 'exceptZero', minimumFractionDigits: 1, maximumFractionDigits: 2,
});
const sellerIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type HistoryLoad =
  | { kind: 'loading' }
  | { kind: 'ready'; value: PaginatedResult<ReputationEvent> }
  | { kind: 'error'; message: string };

function ReputationHistory({ client }: { client: AuthApi }) {
  const [history, setHistory] = useState<HistoryLoad>({ kind: 'loading' });
  const [sellerInput, setSellerInput] = useState('');
  const [sellerId, setSellerId] = useState('');
  const [invalidSeller, setInvalidSeller] = useState(false);
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    void client.listReputationEvents(sellerId, page, request.signal).then(
      (value) => {
        if (request.signal.aborted) return;
        const lastPage = Math.max(1, value.meta.totalPages);
        if (page > lastPage) {
          setPage(lastPage);
          return;
        }
        setHistory({ kind: 'ready', value });
      },
      (failure: unknown) => {
        if (request.signal.aborted) return;
        if (failure instanceof ApiError && failure.status === 401) client.clearSession();
        setHistory({ kind: 'error', message: marketplaceError(failure) });
      },
    );
    return () => request.abort();
  }, [client, sellerId, page, attempt]);

  function reload() {
    setHistory({ kind: 'loading' });
    setAttempt((count) => count + 1);
  }

  function filter(value: string) {
    const id = value.trim().toLowerCase();
    if (id && !sellerIdPattern.test(id)) {
      setInvalidSeller(true);
      return;
    }
    setInvalidSeller(false);
    setSellerId(id);
    setPage(1);
    reload();
  }

  function changePage(nextPage: number) {
    setHistory({ kind: 'loading' });
    setPage(nextPage);
  }

  const result = history.kind === 'ready' ? history.value : undefined;
  return (
    <section className={styles.panel} aria-label="Tra cứu lịch sử uy tín">
      <form
        className={styles.filters}
        onSubmit={(event) => {
          event.preventDefault();
          filter(sellerInput);
        }}
      >
        <label className={styles.sellerFilter}>
          Mã người bán
          <input
            type="text"
            autoComplete="off"
            value={sellerInput}
            placeholder="Nhập UUID người bán"
            aria-invalid={invalidSeller}
            aria-describedby={invalidSeller ? 'reputation-seller-error' : undefined}
            onChange={(event) => {
              setSellerInput(event.currentTarget.value);
              setInvalidSeller(false);
            }}
          />
        </label>
        <button className={styles.primaryButton} type="submit">Lọc</button>
        {(sellerId || sellerInput) && (
          <button
            className={styles.button}
            type="button"
            onClick={() => {
              setSellerInput('');
              filter('');
            }}
          >
            Bỏ lọc
          </button>
        )}
        {invalidSeller && (
          <p id="reputation-seller-error" className={styles.filterError} role="alert">Nhập mã người bán theo định dạng UUID.</p>
        )}
      </form>
      <div className={styles.results} aria-busy={history.kind === 'loading'}>
        {history.kind === 'loading' && <p className={styles.feedback} role="status">Đang tải lịch sử uy tín…</p>}
        {history.kind === 'error' && (
          <div className={styles.feedback}>
            <p role="alert">{history.message}</p>
            <button className={styles.button} type="button" onClick={reload}>Thử lại</button>
          </div>
        )}
        {result && result.data.length === 0 && (
          <p className={styles.feedback}>
            {sellerId ? 'Người bán này chưa có thay đổi điểm uy tín.' : 'Chưa có thay đổi điểm uy tín.'}
          </p>
        )}
        {result && result.data.length > 0 && (
          <>
            <div className={styles.tableRegion} role="region" aria-label="Bảng lịch sử uy tín" tabIndex={0}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">Thời điểm</th>
                    <th scope="col">Mã người bán</th>
                    <th scope="col">Điểm trước</th>
                    <th scope="col">Điểm sau</th>
                    <th scope="col">Thay đổi</th>
                    <th scope="col">Lý do</th>
                  </tr>
                </thead>
                <tbody>
                  {result.data.map((event) => (
                    <tr key={event.id}>
                      <td><time dateTime={event.createdAt}>{dateTime.format(new Date(event.createdAt))}</time></td>
                      <td><code>{event.sellerId}</code></td>
                      <td>{score.format(event.beforeScore)}</td>
                      <td>{score.format(event.afterScore)}</td>
                      <td data-negative={event.delta < 0}>{scoreChange.format(event.delta)}</td>
                      <td className={styles.reason}>{event.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {result.meta.totalPages > 1 && (
              <nav className={styles.pagination} aria-label="Phân trang lịch sử uy tín">
                <button className={styles.button} type="button" disabled={page <= 1} onClick={() => changePage(page - 1)}>
                  Trước
                </button>
                <span>Trang {result.meta.page} / {result.meta.totalPages}</span>
                <button
                  className={styles.button}
                  type="button"
                  disabled={page >= result.meta.totalPages}
                  onClick={() => changePage(page + 1)}
                >
                  Sau
                </button>
              </nav>
            )}
          </>
        )}
      </div>
    </section>
  );
}

export function AdminReputationPage({ client = authApi }: { client?: AuthApi }) {
  const session = useSession(client);
  return (
    <MarketplaceShell client={client} adminArea>
      {session && (
        <div className={styles.page}>
          <header className={styles.heading}><h1>Lịch sử uy tín</h1></header>
          {session.user.role === 'ADMIN' ? (
            <ReputationHistory client={client} key={session.accessToken} />
          ) : (
            <p role="alert">Bạn không có quyền xem lịch sử uy tín.</p>
          )}
        </div>
      )}
    </MarketplaceShell>
  );
}
