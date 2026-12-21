'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {
  chatAttachmentMaxBytes,
  chatAttachmentMimeTypes,
  getMockDraft,
  saveMockDraft,
  type MockConversation,
} from '../mock-conversations';
import type { ChatAttachment } from '../types';
import type { PostStatus } from '../../posts/types';
import styles from './chat.module.css';

const currency = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
const fileSize = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });
const messageLengthLimit = 10_000;
const maxTimeoutMs = 2_147_483_647;
const listingStatusLabels: Record<PostStatus, string> = {
  ACTIVE: 'Đang bán',
  HIDDEN: 'Đã ẩn',
  SOLD: 'Đã bán',
  CLOSED: 'Đã đóng',
};

type ThreadAttachment = Partial<Pick<ChatAttachment, 'sizeBytes' | 'status' | 'mimeType'>> & {
  fileName: string;
  expiresAt?: string;
  blob?: Blob;
  onDownload?: () => Promise<Blob>;
};

function isViewableMime(mimeType: string | undefined): boolean {
  return Boolean(
    mimeType &&
      (mimeType.startsWith('image/') || ['application/pdf', 'text/plain'].includes(mimeType)),
  );
}

type ThreadMessage = {
  id: string;
  sender: 'self' | 'other';
  time: string;
} & (
  | { type: 'TEXT'; text: string | null; expiresAt?: string }
  | { type: 'ATTACHMENT'; attachment: ThreadAttachment }
);

export type ConversationView = Pick<MockConversation, 'id' | 'participant' | 'status'> & {
  canSend?: boolean;
  listing: Partial<MockConversation['listing']> & { status?: PostStatus };
  messages: readonly ThreadMessage[];
};

export type SendDraft = (
  text: string,
  file: File | undefined,
  markSent: (part: 'text' | 'file') => void,
) => void | Promise<void>;

function expirationTime(expiresAt: string | undefined): number {
  return expiresAt === undefined ? Infinity : Date.parse(expiresAt);
}

function nextMessageExpiration(messages: readonly ThreadMessage[], now: number): number {
  let next = Infinity;
  for (const message of messages) {
    const expiresAt = message.type === 'TEXT' ? message.expiresAt : message.attachment.expiresAt;
    const expiration = expirationTime(expiresAt);
    if (expiration > now && expiration < next) next = expiration;
  }
  return next;
}

function attachmentSize(bytes: number) {
  if (bytes >= 1024 * 1024) return `${fileSize.format(bytes / (1024 * 1024))} MB`;
  if (bytes >= 1024) return `${fileSize.format(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function AttachmentCard({
  attachment,
  now,
  onRemove,
  removeDisabled,
}: {
  attachment: ThreadAttachment;
  now: number;
  onRemove?: () => void;
  removeDisabled?: boolean;
}) {
  const { fileName, sizeBytes, onDownload } = attachment;
  const [downloadedBlob, setDownloadedBlob] = useState<Blob>();
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string>();
  const [markedExpired, setMarkedExpired] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const isExpiredOrDeleted =
    markedExpired ||
    attachment.status === 'EXPIRED' ||
    attachment.status === 'DELETED' ||
    expirationTime(attachment.expiresAt) <= now;
  const activeBlob = attachment.blob ?? downloadedBlob;
  const blob = attachment.status === 'ACTIVE' && !isExpiredOrDeleted ? activeBlob : undefined;
  const [preview, setPreview] = useState<{ blob: Blob; url: string }>();
  const url = preview?.blob === blob ? preview?.url : undefined;
  const effectiveMime = blob?.type || attachment.mimeType;
  const canView = Boolean(blob ? isViewableMime(blob.type) : isViewableMime(effectiveMime));

  useEffect(() => {
    if (!blob || typeof URL.createObjectURL !== 'function') return;
    const objectUrl = URL.createObjectURL(blob);
    setPreview({ blob, url: objectUrl });
    return () => URL.revokeObjectURL(objectUrl);
  }, [blob]);

  async function fetchAndDeliver(mode: 'open' | 'save') {
    if (!onDownload || downloading || isExpiredOrDeleted) return;
    setDownloadError(undefined);
    setDownloading(true);
    try {
      const nextBlob = downloadedBlob ?? (await onDownload());
      if (!mounted.current) return;
      setDownloadedBlob(nextBlob);
      if (typeof URL.createObjectURL === 'function') {
        const objectUrl = URL.createObjectURL(nextBlob);
        if (mode === 'save') {
          const anchor = document.createElement('a');
          anchor.href = objectUrl;
          anchor.download = fileName;
          anchor.rel = 'noopener noreferrer';
          document.body.appendChild(anchor);
          anchor.click();
          anchor.remove();
        } else {
          window.open(objectUrl, '_blank', 'noopener,noreferrer');
        }
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
      }
    } catch (error) {
      if (!mounted.current) return;
      const err = error as { status?: number; code?: string; message?: string };
      if (err?.code === 'ATTACHMENT_EXPIRED' || err?.status === 409) {
        setMarkedExpired(true);
        return;
      }
      setDownloadError(
        typeof err?.message === 'string' && err.message.trim()
          ? err.message
          : 'Không thể tải tệp đính kèm.',
      );
    } finally {
      if (mounted.current) setDownloading(false);
    }
  }

  const canFetchFromServer = Boolean(
    !onRemove && !url && attachment.status === 'ACTIVE' && !isExpiredOrDeleted && onDownload,
  );

  return (
    <div className={styles.attachmentCard}>
      {url && blob?.type.startsWith('image/') && (
        <Image
          src={url}
          alt=""
          width={160}
          height={100}
          unoptimized
          className={styles.attachmentImage}
        />
      )}
      <div className={styles.attachmentInfo}>
        <strong>{fileName}</strong>
        {sizeBytes !== undefined && <span>{attachmentSize(sizeBytes)}</span>}
        {isExpiredOrDeleted && <span className={styles.expiredFile}>Tệp đã hết hạn lưu trữ</span>}
        {downloadError && (
          <span className={styles.expiredFile} role="alert">
            {downloadError}
          </span>
        )}
      </div>
      {(url || onRemove || canFetchFromServer) && (
        <div className={styles.attachmentActions}>
          {url && canView && (
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Xem tệp ${fileName}`}
            >
              Xem tệp
            </a>
          )}
          {url && !onRemove && (
            <a href={url} download={fileName} aria-label={`Tải tệp ${fileName}`}>
              Tải xuống
            </a>
          )}
          {canFetchFromServer && canView && (
            <button
              type="button"
              disabled={downloading}
              aria-label={`Xem tệp ${fileName}`}
              onClick={() => void fetchAndDeliver('open')}
            >
              {downloading ? 'Đang tải…' : 'Xem tệp'}
            </button>
          )}
          {canFetchFromServer && (
            <button
              type="button"
              disabled={downloading}
              aria-label={`Tải tệp ${fileName}`}
              onClick={() => void fetchAndDeliver('save')}
            >
              {downloading ? 'Đang tải…' : 'Tải xuống'}
            </button>
          )}
          {onRemove && (
            <button type="button" onClick={onRemove} disabled={removeDisabled}>
              Bỏ tệp
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function Avatar({ name }: { name: string }) {
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(-2)
    .map((part) => part[0])
    .join('');
  return (
    <span className={styles.avatar} aria-hidden="true">
      {initials}
    </span>
  );
}

function RelatedListing({ conversation, demo }: { conversation: ConversationView; demo: boolean }) {
  const { listing, status } = conversation;
  const [imageFailed, setImageFailed] = useState(false);
  const listingStatus =
    listing.status ?? (demo ? (status === 'ARCHIVED' ? 'SOLD' : 'ACTIVE') : undefined);

  return (
    <aside className={styles.related} aria-label="Tin liên quan">
      {listing.imageUrl && !imageFailed && (
        <Image
          src={listing.imageUrl}
          alt=""
          width={48}
          height={48}
          unoptimized
          className={styles.listingImage}
          onError={() => setImageFailed(true)}
        />
      )}
      <div className={styles.listingSummary}>
        <strong>{listing.title ?? 'Tin liên quan'}</strong>
        {listing.price !== undefined && (
          <p>
            <b>{currency.format(listing.price)}</b>
            {listing.condition && ` · ${listing.condition}`}
          </p>
        )}
      </div>
      {listingStatus && (
        <span className={styles.badge} data-archived={listingStatus !== 'ACTIVE'}>
          {listingStatusLabels[listingStatus]}
        </span>
      )}
      {listing.id && (
        <Link className={styles.detailsLink} href={`/posts/${encodeURIComponent(listing.id)}`}>
          Xem tin
        </Link>
      )}
    </aside>
  );
}

export function ConversationThread({
  userId,
  conversation,
  onSend,
  actions,
  historyActions,
  historyReady = true,
  demo = true,
}: {
  userId: string;
  conversation: ConversationView;
  onSend: SendDraft;
  actions?: React.ReactNode;
  historyActions?: React.ReactNode;
  historyReady?: boolean;
  demo?: boolean;
}) {
  const [draft, setDraft] = useState(() => getMockDraft(userId, conversation.id));
  const { text, file } = draft;
  const titleId = useId();
  const [fileError, setFileError] = useState<string>();
  const [sending, setSending] = useState(false);
  const [, refreshExpiration] = useState(0);
  const sendPending = useRef(false);
  const restoreComposerFocus = useRef(false);
  const picker = useRef<HTMLInputElement>(null);
  const composer = useRef<HTMLFormElement>(null);
  const messageInput = useRef<HTMLTextAreaElement>(null);
  const attachButton = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const history = useRef<HTMLDivElement>(null);
  const previousHistory = useRef<{ first?: string; last?: string; height: number }>({ height: 0 });
  const archived = conversation.status === 'ARCHIVED' || conversation.canSend === false;
  const { messages, participant } = conversation;
  const now = Date.now();
  const nextExpiration = nextMessageExpiration(messages, now);
  // Keep the textarea enabled while a send is in flight: disabling it would blur it and
  // force the user to click back into the box after every message.
  const composerLocked = !historyReady || archived;
  const composerDisabled = composerLocked || sending;
  const canSend = !composerDisabled && Boolean(text.trim() || file);
  const firstMessageId = messages[0]?.id;
  const lastMessageId = messages.at(-1)?.id;

  function updateDraft(nextDraft: typeof draft) {
    setDraft(nextDraft);
    saveMockDraft(userId, conversation.id, nextDraft);
  }

  function submitDraft(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSend || sendPending.current) return;
    let remainingDraft = draft;
    setFileError(undefined);
    const result = onSend(text, file, (part) => {
      remainingDraft = part === 'text' ? { ...remainingDraft, text: '' } : { text: remainingDraft.text };
      updateDraft(remainingDraft);
    });
    if (!result) {
      updateDraft({ text: '' });
      return;
    }
    const active = typeof document === 'undefined' ? null : document.activeElement;
    restoreComposerFocus.current = Boolean(active && composer.current?.contains(active));
    sendPending.current = true;
    setSending(true);
    void result.finally(() => {
      sendPending.current = false;
      setSending(false);
    });
  }

  useEffect(() => {
    title.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (sending || !restoreComposerFocus.current) return;
    restoreComposerFocus.current = false;
    const input = messageInput.current;
    if (!input || input.disabled) return;
    const active = document.activeElement;
    // Only pull focus back when the user has not moved it somewhere else meanwhile.
    if (!active || active === document.body || composer.current?.contains(active)) {
      input.focus({ preventScroll: true });
    }
  }, [sending]);

  useEffect(() => {
    if (!Number.isFinite(nextExpiration)) return;

    let timer: number | undefined;
    function scheduleExpirationCheck() {
      window.clearTimeout(timer);
      const delay = nextExpiration - Date.now();
      if (delay <= 0) {
        refreshExpiration((value) => value + 1);
        return;
      }
      timer = window.setTimeout(scheduleExpirationCheck, Math.min(delay, maxTimeoutMs));
    }

    scheduleExpirationCheck();
    document.addEventListener('visibilitychange', scheduleExpirationCheck);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', scheduleExpirationCheck);
    };
  }, [nextExpiration]);

  useEffect(() => {
    const log = history.current;
    if (!log) return;
    const previous = previousHistory.current;
    if (previous.last !== lastMessageId) log.scrollTop = log.scrollHeight;
    else if (firstMessageId !== previous.first && previous.first) {
      log.scrollTop += log.scrollHeight - previous.height;
    }
    previousHistory.current = {
      first: firstMessageId,
      last: lastMessageId,
      height: log.scrollHeight,
    };
  }, [firstMessageId, lastMessageId]);

  return (
    <section className={styles.thread} aria-labelledby={titleId}>
      <header className={styles.threadHeader}>
        {!actions && (
          <Link
            href="/messages"
            className={styles.backLink}
            aria-label="Quay về danh sách hội thoại"
          >
            <span aria-hidden="true">‹</span> Hội thoại
          </Link>
        )}
        <Avatar name={participant} />
        <div className={styles.threadTitle}>
          <h2 id={titleId} ref={title} tabIndex={-1}>
            {participant}
          </h2>
        </div>
        <span className={styles.badge} data-archived={archived}>
          {archived ? 'Chỉ đọc' : 'Đang mở'}
        </span>
        {actions}
      </header>

      <div>
        <RelatedListing key={conversation.listing.imageUrl} conversation={conversation} demo={demo} />
        {historyActions}
      </div>

      <div
        ref={history}
        className={styles.history}
        role="log"
        aria-label="Lịch sử tin nhắn"
        tabIndex={0}
      >
        {messages.length ? (
          <ol className={styles.messages}>
            {messages.map((message) => (
              <li key={message.id} className={styles.bubble} data-own={message.sender === 'self'}>
                {message.type === 'TEXT' ? (
                  message.text === null || expirationTime(message.expiresAt) <= now ? (
                    <p className={styles.expiredMessage}>Tin nhắn đã hết hạn lưu trữ</p>
                  ) : (
                    <p>{message.text}</p>
                  )
                ) : (
                  <AttachmentCard attachment={message.attachment} now={now} />
                )}
                <small>
                  {message.sender === 'self' ? 'Bạn' : participant} · {message.time}
                </small>
              </li>
            ))}
          </ol>
        ) : historyReady ? (
          <p className={styles.empty}>
            {demo
              ? 'Chưa có tin nhắn. Hãy hỏi người bán về món đồ bạn quan tâm.'
              : 'Chưa có tin nhắn.'}
          </p>
        ) : null}
      </div>

      <div className={styles.threadFooter}>
        {archived && (
          <p className={styles.archivedNotice}>
            {demo
              ? 'Tin đã kết thúc. Bạn vẫn có thể xem lịch sử hội thoại.'
              : 'Hội thoại hiện chỉ đọc. Bạn vẫn có thể xem lịch sử tin nhắn.'}
          </p>
        )}
        {fileError && (
          <p className={styles.fileError} role="alert">
            {fileError}
          </p>
        )}
        {file && (
          <div className={styles.filePreview} role="group" aria-label="Tệp chờ gửi">
            <AttachmentCard
              attachment={{
                status: 'ACTIVE',
                fileName: file.name,
                sizeBytes: file.size,
                blob: file,
              }}
              now={now}
              removeDisabled={sending}
              onRemove={() => {
                updateDraft({ text });
                attachButton.current?.focus();
              }}
            />
          </div>
        )}
        <form ref={composer} className={styles.composer} onSubmit={submitDraft}>
          <input
            type="file"
            ref={picker}
            hidden
            disabled={composerDisabled}
            aria-label="Chọn tệp đính kèm"
            accept={chatAttachmentMimeTypes.join(',')}
            onChange={(event) => {
              const picked = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (!picked || composerDisabled) return;
              if (picked.size > chatAttachmentMaxBytes) {
                updateDraft({ text });
                setFileError(
                  'Tệp vượt quá 10 MB. Bạn có thể chia sẻ liên kết Google Drive trong tin nhắn.',
                );
                return;
              }
              if (!chatAttachmentMimeTypes.some((type) => type === picked.type)) {
                updateDraft({ text });
                setFileError(
                  'Định dạng tệp chưa được hỗ trợ. Hãy chọn ảnh JPEG, PNG, WebP hoặc tệp PDF, Word, Excel, TXT.',
                );
                return;
              }
              setFileError(undefined);
              updateDraft({ text, file: picked });
            }}
          />
          <button
            type="button"
            ref={attachButton}
            className={styles.attachButton}
            disabled={composerDisabled}
            aria-label="Đính kèm tệp"
            onClick={() => picker.current?.click()}
          >
            Đính kèm
          </button>
          <textarea
            ref={messageInput}
            aria-label="Tin nhắn của bạn"
            rows={1}
            maxLength={messageLengthLimit}
            placeholder={archived ? 'Hội thoại đã khóa gửi tin' : 'Nhập tin nhắn…'}
            value={text}
            disabled={composerLocked}
            readOnly={sending}
            aria-busy={sending}
            onChange={(event) => updateDraft({ text: event.target.value, file })}
            onKeyDown={(event) => {
              if (
                event.key !== 'Enter' ||
                event.shiftKey ||
                event.nativeEvent.isComposing ||
                event.keyCode === 229
              )
                return;
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }}
          />
          <button type="submit" disabled={!canSend}>
            {sending ? 'Đang gửi…' : 'Gửi'}
          </button>
        </form>
      </div>
    </section>
  );
}
