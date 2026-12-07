'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import type { AuthApi } from '../../auth/api';
import marketplaceStyles from '../../marketplace/marketplace.module.css';
import { getMockConversations, type MockConversation } from '../mock-conversations';
import type { ChatConversation } from '../types';
import { useOpenChat } from './chat-overlay';
import { Avatar } from './conversation-thread';
import {
  conversationHref,
  conversationParticipant,
  formatChatTime,
  handleChatError,
} from './rest-conversation-thread';
import styles from './chat.module.css';

type RecentConversation = {
  id: string;
  participant: string;
  title?: string;
  preview?: string;
  time?: string;
  conversation?: ChatConversation;
};

type RecentLoad =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; items: RecentConversation[] };

function demoPreview(item: MockConversation): RecentConversation {
  const latest = item.messages.at(-1);
  let preview = 'Chưa có tin nhắn';
  if (latest?.type === 'TEXT') {
    preview =
      latest.text === null || (latest.expiresAt && Date.parse(latest.expiresAt) <= Date.now())
        ? 'Tin nhắn đã hết hạn lưu trữ'
        : latest.text;
  } else if (latest?.type === 'ATTACHMENT') {
    const { status, expiresAt, fileName } = latest.attachment;
    preview =
      status !== 'ACTIVE' || (expiresAt && Date.parse(expiresAt) <= Date.now())
        ? 'Tệp đã hết hạn lưu trữ'
        : fileName;
  }
  return {
    id: item.id,
    participant: item.participant,
    title: item.listing.title,
    preview,
    time: latest?.time,
  };
}

export function ConversationPicker({
  userId,
  icon,
  client,
}: {
  userId: string;
  icon: React.ReactNode;
  client: AuthApi;
}) {
  const [recent, setRecent] = useState<RecentLoad | null>(null);
  const [attempt, setAttempt] = useState(0);
  const openChat = useOpenChat();
  const panelId = useId();
  const picker = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const open = recent !== null;

  useEffect(() => {
    if (!open || client.mode === 'mock') return;
    const controller = new AbortController();
    void client.listConversations({ limit: 8 }, controller.signal).then(
      ({ data }) => {
        if (controller.signal.aborted) return;
        setRecent({
          kind: 'ready',
          items: data.map((conversation) => ({
            id: conversation.id,
            participant: conversationParticipant(conversation, userId),
            time: conversation.lastMessageAt
              ? formatChatTime(conversation.lastMessageAt)
              : undefined,
            preview: conversation.lastMessageAt ? undefined : 'Chưa có tin nhắn',
            conversation,
          })),
        });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        const message = handleChatError(client, error);
        if (message) setRecent({ kind: 'error', message });
      },
    );
    return () => controller.abort();
  }, [attempt, client, open, userId]);

  useEffect(() => {
    if (!open) return;

    function closeOnOutsidePress(event: PointerEvent) {
      if (event.target instanceof Node && !picker.current?.contains(event.target)) setRecent(null);
    }

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setRecent(null);
      trigger.current?.focus();
    }

    document.addEventListener('pointerdown', closeOnOutsidePress);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePress);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  return (
    <div
      ref={picker}
      className={styles.picker}
      onBlur={(event) => {
        if (
          event.relatedTarget instanceof Node &&
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          setRecent(null);
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className={styles.pickerTrigger}
        aria-label="Tin nhắn"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          if (open) setRecent(null);
          else if (client.mode === 'mock') {
            setRecent({
              kind: 'ready',
              items: getMockConversations(userId).slice(0, 8).map(demoPreview),
            });
          } else setRecent({ kind: 'loading' });
        }}
      >
        {icon}
        <span className={styles.pickerLabel}>Tin nhắn</span>
      </button>
      <section
        id={panelId}
        aria-label="Hội thoại gần đây"
        className={styles.pickerPanel}
        hidden={!open}
      >
        {recent && (
          <>
            <h2>Hội thoại gần đây</h2>
            {recent.kind === 'loading' ? (
              <p role="status">Đang tải hội thoại…</p>
            ) : recent.kind === 'error' ? (
              <>
                <p role="alert">{recent.message}</p>
                <button
                  type="button"
                  className={marketplaceStyles.textButton}
                  onClick={() => {
                    setRecent({ kind: 'loading' });
                    setAttempt((current) => current + 1);
                  }}
                >
                  Tải lại hội thoại
                </button>
              </>
            ) : recent.items.length ? (
              <ul>
                {recent.items.map(({ id, participant, title, preview, time, conversation }) => (
                  <li key={id}>
                    <Link
                      className={styles.conversationLink}
                      href={conversationHref(id)}
                      onClick={(event) => {
                        openChat?.(conversation ?? id, event, trigger.current);
                        setRecent(null);
                      }}
                    >
                      <Avatar name={participant} />
                      <span className={styles.conversationSummary}>
                        <strong>{participant}</strong>
                        {title && <span>{title}</span>}
                        {preview && <small>{preview}</small>}
                      </span>
                      {time && <small>{time}</small>}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p>Chưa có hội thoại nào.</p>
            )}
            <Link href="/messages" className={styles.pickerAllLink} onClick={() => setRecent(null)}>
              Xem tất cả
            </Link>
          </>
        )}
      </section>
    </div>
  );
}
