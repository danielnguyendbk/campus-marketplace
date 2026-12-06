'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { ApiError } from '../../../services/api';
import type { AuthApi } from '../../auth/api';
import { marketplaceError } from '../../marketplace/api';
import { reportReasonLabels, type ReportReasonCode } from '../types';
import styles from './reports.module.css';

const descriptionLimit = 5000;

export function ReportDialog({
  client,
  postId,
  postTitle,
  onClose,
  onSent,
}: {
  client: AuthApi;
  postId: string;
  postTitle: string;
  onClose: () => void;
  onSent: () => void;
}) {
  const headingId = useId();
  const reasonId = useId();
  const descriptionId = useId();
  const errorId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const reasonInput = useRef<HTMLSelectElement>(null);
  const descriptionInput = useRef<HTMLTextAreaElement>(null);
  const confirmation = useRef<HTMLHeadingElement>(null);
  const pending = useRef<AbortController | null>(null);
  const [reason, setReason] = useState<ReportReasonCode | ''>('');
  const [description, setDescription] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState('');
  const missingReason = attempted && !reason;
  const invalidDescription = attempted &&
    (!description.trim() || description.trim().length > descriptionLimit);

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => {
      pending.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (reviewing) confirmation.current?.focus();
    else reasonInput.current?.focus();
  }, [reviewing]);

  function review(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAttempted(true);
    if (!reason) {
      reasonInput.current?.focus();
    } else if (!description.trim() || description.trim().length > descriptionLimit) {
      descriptionInput.current?.focus();
    } else {
      setReviewing(true);
      setFailure('');
    }
  }

  async function confirm() {
    if (!reason || pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setSending(true);
    setFailure('');
    try {
      await client.createReport({ postId, reasonCode: reason, description }, request.signal);
      if (request.signal.aborted) return;
      onSent();
      dialog.current?.close();
    } catch (error) {
      if (request.signal.aborted) return;
      if (error instanceof ApiError && error.status === 401) {
        client.clearSession();
        return;
      }
      setFailure(marketplaceError(error));
    } finally {
      if (pending.current === request) {
        pending.current = null;
        if (!request.signal.aborted) setSending(false);
      }
    }
  }

  return (
    <dialog
      className={styles.dialog}
      ref={dialog}
      aria-labelledby={headingId}
      onClose={onClose}
      onCancel={(event) => {
        if (pending.current) event.preventDefault();
      }}
    >
      <div className={styles.dialogBody}>
        <header className={styles.dialogHeader}>
          <div>
            <h2 id={headingId}>Báo cáo tin bán</h2>
            <p>{postTitle}</p>
          </div>
          <button type="button" className={styles.secondaryButton} disabled={sending}
            onClick={() => dialog.current?.close()}>
            Đóng
          </button>
        </header>
        {reviewing && reason ? (
          <section className={styles.form} aria-labelledby={headingId + '-review'}>
            <h3 id={headingId + '-review'} ref={confirmation} tabIndex={-1}>Xác nhận gửi báo cáo</h3>
            <dl className={styles.reportContent}>
              <div><dt>Lý do</dt><dd>{reportReasonLabels[reason]}</dd></div>
              <div><dt>Nội dung</dt><dd>{description.trim()}</dd></div>
            </dl>
            {failure && <p className={styles.error} role="alert">{failure}</p>}
            <footer className={styles.dialogActions}>
              <button type="button" className={styles.secondaryButton} disabled={sending}
                onClick={() => setReviewing(false)}>
                Chỉnh sửa
              </button>
              <button type="button" className={styles.primaryButton} disabled={sending} onClick={confirm}>
                {sending ? 'Đang gửi…' : 'Xác nhận gửi'}
              </button>
            </footer>
          </section>
        ) : (
          <form className={styles.form} onSubmit={review} noValidate>
            <label htmlFor={reasonId}>Lý do báo cáo</label>
            <select
              ref={reasonInput}
              id={reasonId}
              value={reason}
              required
              aria-invalid={missingReason}
              aria-describedby={missingReason ? errorId + '-reason' : undefined}
              onChange={(event) => setReason(event.currentTarget.value as ReportReasonCode | '')}
            >
              <option value="">Chọn lý do</option>
              {Object.entries(reportReasonLabels).map(([code, label]) => (
                <option key={code} value={code}>{label}</option>
              ))}
            </select>
            {missingReason && <p id={errorId + '-reason'} className={styles.error} role="alert">Vui lòng chọn lý do.</p>}
            <label htmlFor={descriptionId}>Nội dung báo cáo</label>
            <textarea
              ref={descriptionInput}
              id={descriptionId}
              rows={4}
              required
              maxLength={descriptionLimit}
              value={description}
              aria-invalid={invalidDescription}
              aria-describedby={invalidDescription ? errorId + '-description' : undefined}
              onChange={(event) => setDescription(event.currentTarget.value)}
            />
            {invalidDescription && (
              <p id={errorId + '-description'} className={styles.error} role="alert">
                Vui lòng nhập nội dung báo cáo từ 1 đến 5.000 ký tự.
              </p>
            )}
            <footer className={styles.dialogActions}>
              <button type="submit" className={styles.primaryButton}>Tiếp tục</button>
            </footer>
          </form>
        )}
      </div>
    </dialog>
  );
}
