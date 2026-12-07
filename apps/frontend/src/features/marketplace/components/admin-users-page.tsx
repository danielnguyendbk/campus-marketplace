'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { ApiError, type PaginatedResult } from '../../../services/api';
import { authApi, type AuthApi } from '../../auth/api';
import type { VerificationStatus } from '../../auth/types';
import { useSession } from '../../auth/use-session';
import { marketplaceError } from '../api';
import type { AdminUser, AdminUserStatusUpdate, VerificationFilter } from '../types';
import { MarketplaceShell } from './marketplace-shell';
import styles from './admin-users.module.css';

type LoadState<T> =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; value: T };

const statusLabels: Record<VerificationFilter, string> = {
  ALL: 'Tất cả trạng thái',
  PENDING: 'Chờ xác thực',
  APPROVED: 'Đã xác thực',
  REJECTED: 'Từ chối',
  SUSPENDED: 'Đã khóa',
};

const filterOptions = ['ALL', 'APPROVED', 'PENDING', 'REJECTED', 'SUSPENDED'] as const;
const summaryCards = ['ALL', 'APPROVED', 'PENDING', 'SUSPENDED'] as const;
type SummaryStatus = (typeof summaryCards)[number];

const pageSize = 6;
const reputation = new Intl.NumberFormat('vi-VN', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

function roleLabel(role: AdminUser['role']) {
  return role === 'ADMIN' ? 'Quản trị viên' : 'Người dùng';
}

function AccountIdentity({ account }: { account: AdminUser }) {
  const initials = account.displayName
    .split(/\s+/)
    .slice(-2)
    .map((word) => word[0])
    .join('')
    .toLocaleUpperCase('vi');

  return (
    <div className={styles.identity}>
      <span className={styles.avatar} data-status={account.verificationStatus} aria-hidden="true">
        {initials}
      </span>
      <div>
        <strong>{account.displayName}</strong>
        <span className={styles.email}>{account.schoolEmail}</span>
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: VerificationStatus }) {
  return (
    <span className={styles.statusBadge} data-status={status}>
      <span className={styles.dot} aria-hidden="true" />
      {statusLabels[status]}
    </span>
  );
}

function AccountDialog({
  account,
  canUpdate,
  startWithConfirmation,
  onClose,
  onConfirm,
}: {
  account: AdminUser;
  canUpdate: boolean;
  startWithConfirmation: boolean;
  onClose: () => void;
  onConfirm: (update: AdminUserStatusUpdate) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const reasonInput = useRef<HTMLTextAreaElement>(null);
  const savingRequest = useRef(false);
  const titleId = useId();
  const reasonId = useId();
  const errorId = useId();
  const [confirming, setConfirming] = useState(startWithConfirmation && canUpdate);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const suspended = account.verificationStatus === 'SUSPENDED';
  const action = suspended ? 'Mở khóa tài khoản' : 'Khóa tài khoản';

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  useEffect(() => {
    if (confirming) reasonInput.current?.focus();
  }, [confirming]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canUpdate || savingRequest.current) return;
    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      setReasonError(true);
      reasonInput.current?.focus();
      return;
    }
    savingRequest.current = true;
    setSaving(true);
    setSaveError('');
    try {
      await onConfirm({
        verificationStatus: suspended ? 'APPROVED' : 'SUSPENDED',
        reason: trimmedReason,
      });
      dialog.current?.close();
    } catch (failure) {
      setSaveError(marketplaceError(failure));
    } finally {
      savingRequest.current = false;
      setSaving(false);
    }
  }

  return (
    <dialog
      className={styles.dialog}
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={(event) => {
        if (savingRequest.current) event.preventDefault();
      }}
      onClose={onClose}
    >
      <div className={styles.dialogBody}>
        <header className={styles.dialogHeader}>
          <h2 id={titleId}>{confirming ? action : 'Thông tin tài khoản'}</h2>
          <button
            className={styles.closeButton}
            type="button"
            aria-label="Đóng hộp thoại"
            disabled={saving}
            onClick={() => dialog.current?.close()}
          >
            <span aria-hidden="true">×</span>
          </button>
        </header>
        <div className={styles.dialogAccount}>
          <AccountIdentity account={account} />
          <StatusBadge status={account.verificationStatus} />
        </div>
        {confirming ? (
          <form className={styles.reasonForm} onSubmit={submit} noValidate>
            <p>
              {suspended
                ? 'Tài khoản sẽ trở lại trạng thái đã xác thực.'
                : 'Tài khoản sẽ tạm mất quyền truy cập Marketplace.'}
            </p>
            <div className={styles.reasonField}>
              <label htmlFor={reasonId}>Lý do {suspended ? 'mở khóa' : 'khóa'}</label>
              <textarea
                id={reasonId}
                ref={reasonInput}
                rows={3}
                required
                disabled={saving}
                value={reason}
                aria-invalid={reasonError}
                aria-describedby={reasonError ? errorId : undefined}
                onChange={(event) => {
                  setReason(event.target.value);
                  if (reasonError) setReasonError(false);
                }}
              />
              {reasonError && (
                <p className={styles.error} id={errorId} role="alert">Vui lòng nhập lý do.</p>
              )}
            </div>
            {saveError && <p className={styles.error} role="alert">{saveError}</p>}
            <footer className={styles.dialogActions}>
              <button
                className={styles.outlineButton}
                type="button"
                disabled={saving}
                onClick={() => dialog.current?.close()}
              >
                Hủy
              </button>
              <button className={styles.primaryButton} data-danger={!suspended} type="submit" disabled={saving}>
                {saving ? 'Đang lưu…' : action}
              </button>
            </footer>
          </form>
        ) : (
          <>
            <dl className={styles.accountDetails}>
              <div>
                <dt>Vai trò</dt>
                <dd>{roleLabel(account.role)}</dd>
              </div>
              <div>
                <dt>Điểm uy tín</dt>
                <dd>{reputation.format(account.reputationScore)} / 5</dd>
              </div>
              <div>
                <dt>Báo cáo không phản hồi</dt>
                <dd>{account.noResponseCount}</dd>
              </div>
            </dl>
            <footer className={styles.dialogActions}>
              <button className={styles.outlineButton} type="button" onClick={() => dialog.current?.close()}>
                Đóng
              </button>
              {canUpdate && (
                <button
                  className={styles.primaryButton}
                  data-danger={!suspended}
                  type="button"
                  onClick={() => setConfirming(true)}
                >
                  {action}
                </button>
              )}
            </footer>
          </>
        )}
      </div>
    </dialog>
  );
}

function clearExpiredSession(client: AuthApi, failure: unknown) {
  if (failure instanceof ApiError && failure.status === 401) client.clearSession();
}

function AccountDirectory({ client, adminId }: { client: AuthApi; adminId: string }) {
  const [directory, setDirectory] = useState<LoadState<PaginatedResult<AdminUser>>>({ kind: 'loading' });
  const [summary, setSummary] = useState<LoadState<Map<SummaryStatus, number>>>({ kind: 'loading' });
  const [listAttempt, setListAttempt] = useState(0);
  const [summaryAttempt, setSummaryAttempt] = useState(0);
  const [filter, setFilter] = useState<VerificationFilter>('ALL');
  const [page, setPage] = useState(1);
  const [selection, setSelection] = useState<{ account: AdminUser; confirm: boolean }>();
  const [notice, setNotice] = useState('');
  const saveRequest = useRef<AbortController>();
  const result = directory.kind === 'ready' ? directory.value : undefined;
  const pageCount = Math.max(1, result?.meta.totalPages ?? 1);
  const currentPage = result?.meta.page ?? page;
  const firstIndex = (currentPage - 1) * (result?.meta.limit ?? pageSize);

  useEffect(() => {
    const request = new AbortController();
    void client.listAdminUsers(filter, page, request.signal, pageSize).then(
      (value) => {
        if (request.signal.aborted) return;
        const lastPage = Math.max(1, value.meta.totalPages);
        if (page > lastPage) {
          setPage(lastPage);
          return;
        }
        setDirectory({ kind: 'ready', value });
      },
      (failure: unknown) => {
        if (request.signal.aborted) return;
        clearExpiredSession(client, failure);
        setDirectory({ kind: 'error', message: marketplaceError(failure) });
      },
    );
    return () => request.abort();
  }, [client, filter, page, listAttempt]);

  useEffect(() => {
    const request = new AbortController();
    void Promise.all(
      summaryCards.map(async (status) => {
        const { meta } = await client.listAdminUsers(status, 1, request.signal, 1);
        return [status, meta.total] as const;
      }),
    ).then(
      (counts) => {
        if (!request.signal.aborted) setSummary({ kind: 'ready', value: new Map(counts) });
      },
      (failure: unknown) => {
        if (request.signal.aborted) return;
        clearExpiredSession(client, failure);
        setSummary({ kind: 'error', message: marketplaceError(failure) });
        request.abort();
      },
    );
    return () => request.abort();
  }, [client, summaryAttempt]);

  useEffect(() => () => saveRequest.current?.abort(), []);

  function retryList() {
    setDirectory({ kind: 'loading' });
    setListAttempt((count) => count + 1);
  }

  function retrySummary() {
    setSummary({ kind: 'loading' });
    setSummaryAttempt((count) => count + 1);
  }

  function changeFilter(status: VerificationFilter) {
    if (status === filter && page === 1) return;
    setDirectory({ kind: 'loading' });
    setFilter(status);
    setPage(1);
    setNotice('');
  }

  function changePage(nextPage: number) {
    setDirectory({ kind: 'loading' });
    setPage(nextPage);
  }

  async function changeStatus(account: AdminUser, update: AdminUserStatusUpdate) {
    const request = new AbortController();
    saveRequest.current = request;
    try {
      const updated = await client.updateAdminUserStatus(account.id, update, request.signal);
      if (request.signal.aborted) return;
      const action = updated.verificationStatus === 'SUSPENDED' ? 'khóa' : 'mở khóa';
      setNotice(`Đã ${action} tài khoản ${updated.displayName}.`);
      retryList();
      retrySummary();
    } catch (failure) {
      if (request.signal.aborted) return;
      clearExpiredSession(client, failure);
      throw failure;
    } finally {
      if (saveRequest.current === request) saveRequest.current = undefined;
    }
  }

  return (
    <>
      <div
        className={styles.summary}
        role="group"
        aria-label="Tổng quan và lọc nhanh"
        aria-busy={summary.kind === 'loading'}
      >
        {summaryCards.map((status) => (
          <button
            className={styles.statCard}
            key={status}
            data-status={status}
            aria-pressed={filter === status}
            type="button"
            onClick={() => changeFilter(status)}
          >
            <span className={styles.statLabel}>
              <span className={styles.dot} aria-hidden="true" />
              {status === 'ALL' ? 'Tổng tài khoản' : statusLabels[status]}
            </span>
            <strong>{summary.kind === 'ready' ? summary.value.get(status) : '—'}</strong>
          </button>
        ))}
      </div>
      {summary.kind === 'error' && (
        <div className={styles.empty}>
          <p role="alert">Chưa tải được số liệu tài khoản. {summary.message}</p>
          <button type="button" className={styles.outlineButton} onClick={retrySummary}>
            Thử lại số liệu
          </button>
        </div>
      )}

      <section className={styles.directory} aria-labelledby="account-list-title">
        <header className={styles.tableHeader}>
          <div>
            <h2 id="account-list-title">Danh sách tài khoản</h2>
            {result && <p>{result.meta.total} tài khoản</p>}
          </div>
          <label className={styles.filter}>
            Trạng thái
            <select
              value={filter}
              onChange={(event) => changeFilter(event.currentTarget.value as VerificationFilter)}
            >
              {filterOptions.map((status) => (
                <option key={status} value={status}>{statusLabels[status]}</option>
              ))}
            </select>
          </label>
        </header>
        <p className={notice ? styles.notice : styles.visuallyHidden} role="status">{notice}</p>
        {directory.kind === 'loading' ? (
          <p className={styles.empty} role="status">Đang tải danh sách tài khoản…</p>
        ) : directory.kind === 'error' ? (
          <div className={styles.empty}>
            <p role="alert">{directory.message}</p>
            <button type="button" className={styles.outlineButton} onClick={retryList}>
              Thử lại danh sách
            </button>
          </div>
        ) : directory.value.data.length > 0 ? (
          <div className={styles.tableRegion} role="region" aria-labelledby="account-list-title" tabIndex={0}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">Tài khoản</th>
                  <th className={styles.secondaryColumn} scope="col">Vai trò</th>
                  <th scope="col">Trạng thái</th>
                  <th className={styles.secondaryColumn} scope="col">Điểm uy tín</th>
                  <th scope="col">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {directory.value.data.map((account) => {
                  const suspended = account.verificationStatus === 'SUSPENDED';
                  const action = suspended ? 'Mở khóa' : 'Khóa';
                  return (
                    <tr key={account.id}>
                      <th scope="row"><AccountIdentity account={account} /></th>
                      <td className={styles.secondaryColumn}>{roleLabel(account.role)}</td>
                      <td><StatusBadge status={account.verificationStatus} /></td>
                      <td className={styles.secondaryColumn}>
                        <span className={styles.score}>{reputation.format(account.reputationScore)}</span>
                        <span className={styles.scoreScale}> / 5</span>
                      </td>
                      <td>
                        <div className={styles.rowActions}>
                          <button
                            className={styles.rowButton}
                            aria-label={`Chi tiết tài khoản ${account.displayName}`}
                            type="button"
                            onClick={() => setSelection({ account, confirm: false })}
                          >
                            Chi tiết
                          </button>
                          {account.id !== adminId && (
                            <button
                              className={styles.rowButton}
                              data-access={suspended ? 'restore' : 'suspend'}
                              aria-label={`${action} tài khoản ${account.displayName}`}
                              type="button"
                              onClick={() => setSelection({ account, confirm: true })}
                            >
                              {action}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className={styles.empty}>Chưa có tài khoản ở trạng thái này.</p>
        )}
        {result && result.data.length > 0 && (
          <footer className={styles.tableFooter}>
            <p>
              Hiển thị {firstIndex + 1}–{firstIndex + result.data.length} trên {result.meta.total}
            </p>
            <nav className={styles.pagination} aria-label="Phân trang tài khoản">
              <button
                className={styles.outlineButton}
                type="button"
                disabled={currentPage === 1}
                onClick={() => changePage(currentPage - 1)}
              >
                Trang trước
              </button>
              <span aria-live="polite">Trang {currentPage}/{pageCount}</span>
              <button
                className={styles.outlineButton}
                type="button"
                disabled={currentPage >= pageCount}
                onClick={() => changePage(currentPage + 1)}
              >
                Trang sau
              </button>
            </nav>
          </footer>
        )}
      </section>

      {selection && (
        <AccountDialog
          account={selection.account}
          canUpdate={selection.account.id !== adminId}
          startWithConfirmation={selection.confirm}
          onClose={() => setSelection(undefined)}
          onConfirm={(update) => changeStatus(selection.account, update)}
        />
      )}
    </>
  );
}

export function AdminUsersPage({ client = authApi }: { client?: AuthApi }) {
  const session = useSession(client);
  return (
    <MarketplaceShell client={client} adminArea>
      {session && (
        <div className={styles.workspace}>
          <header className={styles.heading}>
            <div>
              <h1>Quản lý tài khoản</h1>
              <p>Kiểm tra trạng thái xác thực và quản lý quyền truy cập Marketplace.</p>
            </div>
          </header>
          {session.user.role === 'ADMIN' ? (
            <AccountDirectory key={session.user.id} client={client} adminId={session.user.id} />
          ) : (
            <p className={styles.empty} role="alert">Bạn không có quyền quản lý tài khoản.</p>
          )}
        </div>
      )}
    </MarketplaceShell>
  );
}
