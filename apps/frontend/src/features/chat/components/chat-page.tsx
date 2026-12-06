'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { authApi, type AuthApi } from '../../auth/api';
import { canPublishMarketplacePosts } from '../../auth/types';
import { useSession } from '../../auth/use-session';
import { MarketplaceShell } from '../../marketplace/components/marketplace-shell';
import marketplaceStyles from '../../marketplace/marketplace.module.css';
import { getMockConversations, sendMockMessage } from '../mock-conversations';
import type { ChatConversation } from '../types';
import { Avatar, ConversationThread } from './conversation-thread';
import {
  conversationHref,
  conversationParticipant,
  formatChatTime,
  handleChatError,
  RestConversationThread,
} from './rest-conversation-thread';
import styles from './chat.module.css';

function Inbox({
  userId,
  postId,
  conversationId,
}: {
  userId: string;
  postId?: string;
  conversationId?: string;
}) {
  const [conversations, setConversations] = useState(() => getMockConversations(userId));
  const selectedId = postId ?? conversationId;
  const conversation = conversations.find(({ id }) => selectedId === id);

  return (
    <div className={styles.inboxWorkspace} data-has-thread={Boolean(conversation)}>
      <section className={styles.conversationList} aria-labelledby="chat-inbox-title">
        <div className={styles.conversationListHeader}>
          <h2 id="chat-inbox-title">Hội thoại</h2>
          <p className={styles.demoNotice}>Dữ liệu mô phỏng</p>
          {selectedId && !conversation && (
            <p className={styles.demoNotice} role="status">
              {postId
                ? 'Mở lại từ chi tiết tin bán để tiếp tục hội thoại với người đăng.'
                : 'Không tìm thấy hội thoại trong tab này.'}
            </p>
          )}
        </div>
        <ul>
          {conversations.map((item) => {
            const latest = item.messages.at(-1);
            const latestIsExpiredText =
              latest?.type === 'TEXT' &&
              (latest.text === null ||
                (latest.expiresAt ? new Date(latest.expiresAt) <= new Date() : false));
            const latestIsExpiredAttachment =
              latest?.type === 'ATTACHMENT' &&
              (latest.attachment.status === 'EXPIRED' ||
                latest.attachment.status === 'DELETED' ||
                (latest.attachment.expiresAt
                  ? new Date(latest.attachment.expiresAt) <= new Date()
                  : false));
            const preview =
              latest?.type === 'ATTACHMENT'
                ? latestIsExpiredAttachment
                  ? 'Tệp đã hết hạn lưu trữ'
                  : latest.attachment.fileName
                : latestIsExpiredText
                  ? 'Tin nhắn đã hết hạn lưu trữ'
                  : latest?.text;
            return (
              <li key={item.id}>
                <Link
                  className={styles.conversationLink}
                  href={`/messages?conversation=${encodeURIComponent(item.id)}`}
                  aria-current={item.id === selectedId ? 'page' : undefined}
                >
                  <Avatar name={item.participant} />
                  <span className={styles.conversationSummary}>
                    <strong>{item.participant}</strong>
                    <span>{item.listing.title}</span>
                    <small>{preview ?? 'Chưa có tin nhắn'}</small>
                  </span>
                  <small>{latest?.time}</small>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
      {conversation ? (
        <ConversationThread
          key={conversation.id}
          userId={userId}
          conversation={conversation}
          onSend={(message, file) =>
            setConversations(sendMockMessage(userId, conversation.id, message, file))
          }
        />
      ) : (
        <div className={styles.chooseConversation}>
          <p>Chọn một cuộc trò chuyện</p>
        </div>
      )}
    </div>
  );
}

type InboxPage = { items: ChatConversation[]; page: number; totalPages: number };
const inboxPageSize = 20;

function uniqueConversations(items: ChatConversation[]): ChatConversation[] {
  return [...new Map(items.map((item) => [item.id, item])).values()];
}

function RestInbox({
  client,
  userId,
  postId,
  conversationId,
}: {
  client: AuthApi;
  userId: string;
  postId?: string;
  conversationId?: string;
}) {
  const [page, setPage] = useState<InboxPage>();
  const [opened, setOpened] = useState<ChatConversation>();
  const [listError, setListError] = useState<string>();
  const [openError, setOpenError] = useState<string>();
  const [loadingMore, setLoadingMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const moreRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      if (postId) {
        try {
          const result = await client.openConversation(postId, controller.signal);
          if (controller.signal.aborted) return;
          setOpened(result);
        } catch (error) {
          if (controller.signal.aborted) return;
          const message = handleChatError(client, error);
          if (!message) return;
          setOpenError(message);
        }
      }

      try {
        let result = await client.listConversations({ limit: inboxPageSize }, controller.signal);
        if (controller.signal.aborted) return;
        const items = [...result.data];
        if (conversationId && !postId) {
          for (
            let nextPage = 2;
            nextPage <= result.meta.totalPages &&
            !items.some((item) => item.id.toLowerCase() === conversationId.toLowerCase());
            nextPage += 1
          ) {
            result = await client.listConversations(
              { page: nextPage, limit: inboxPageSize },
              controller.signal,
            );
            if (controller.signal.aborted) return;
            items.push(...result.data);
          }
        }
        setPage({
          items: uniqueConversations(items),
          page: result.meta.page,
          totalPages: result.meta.totalPages,
        });
      } catch (error) {
        if (!controller.signal.aborted) setListError(handleChatError(client, error));
      }
    })();
    return () => {
      controller.abort();
      moreRequest.current?.abort();
      moreRequest.current = null;
    };
  }, [attempt, client, conversationId, postId]);

  async function loadMore() {
    if (!page || page.page >= page.totalPages || moreRequest.current) return;
    const controller = new AbortController();
    moreRequest.current = controller;
    setLoadingMore(true);
    setListError(undefined);
    try {
      const result = await client.listConversations(
        { page: page.page + 1, limit: inboxPageSize },
        controller.signal,
      );
      if (!controller.signal.aborted) {
        setPage({
          items: uniqueConversations([...page.items, ...result.data]),
          page: result.meta.page,
          totalPages: result.meta.totalPages,
        });
      }
    } catch (error) {
      if (!controller.signal.aborted) setListError(handleChatError(client, error));
    } finally {
      if (moreRequest.current === controller) {
        moreRequest.current = null;
        setLoadingMore(false);
      }
    }
  }

  function retry() {
    setListError(undefined);
    setOpenError(undefined);
    setPage(undefined);
    setAttempt((current) => current + 1);
  }

  const selectedId = (opened?.id ?? conversationId)?.toLowerCase();
  const items = opened
    ? uniqueConversations([opened, ...(page?.items ?? [])])
    : (page?.items ?? []);
  const conversation = items.find((item) => item.id.toLowerCase() === selectedId);
  const opening = postId && !opened && !openError;

  return (
    <div className={styles.inboxWorkspace} data-has-thread={Boolean(conversation)}>
      <section className={styles.conversationList} aria-labelledby="chat-inbox-title">
        <div className={styles.conversationListHeader}>
          <h2 id="chat-inbox-title">Hội thoại</h2>
          {opening && <p role="status">Đang mở hội thoại…</p>}
          {!page && !opening && !listError && <p role="status">Đang tải hội thoại…</p>}
          {openError && (
            <>
              <p role="alert">{openError}</p>
              <button className={marketplaceStyles.textButton} type="button" onClick={retry}>
                Thử mở lại hội thoại
              </button>
            </>
          )}
          {listError && (
            <>
              <p role="alert">{listError}</p>
              {!page && (
                <button className={marketplaceStyles.textButton} type="button" onClick={retry}>
                  Tải lại hội thoại
                </button>
              )}
            </>
          )}
          {page && !items.length && <p>Chưa có hội thoại nào.</p>}
          {page && conversationId && !conversation && !opening && !openError && (
            <p role="status">Không tìm thấy hội thoại.</p>
          )}
        </div>
        {items.length > 0 && (
          <ul>
            {items.map((item) => {
              const participant = conversationParticipant(item, userId);
              return (
                <li key={item.id}>
                  <Link
                    className={styles.conversationLink}
                    href={conversationHref(item.id)}
                    aria-current={item.id.toLowerCase() === selectedId ? 'page' : undefined}
                  >
                    <Avatar name={participant} />
                    <span className={styles.conversationSummary}>
                      <strong>{participant}</strong>
                      {!item.lastMessageAt && <small>Chưa có tin nhắn</small>}
                    </span>
                    {item.lastMessageAt && <small>{formatChatTime(item.lastMessageAt)}</small>}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        {page && page.page < page.totalPages && (
          <button
            className={marketplaceStyles.textButton}
            type="button"
            onClick={loadMore}
            disabled={loadingMore}
          >
            {loadingMore ? 'Đang tải thêm…' : 'Tải thêm hội thoại'}
          </button>
        )}
      </section>
      {conversation ? (
        <RestConversationThread
          key={conversation.id}
          client={client}
          conversation={conversation}
          userId={userId}
        />
      ) : (
        <div className={styles.chooseConversation}>
          <p>Chọn một cuộc trò chuyện</p>
        </div>
      )}
    </div>
  );
}

export function ChatPage({
  postId,
  conversationId,
  client = authApi,
}: {
  postId?: string;
  conversationId?: string;
  client?: AuthApi;
}) {
  const user = useSession(client)?.user;

  return (
    <MarketplaceShell client={client} section="messages">
      {user &&
        (canPublishMarketplacePosts(user) ? (
          client.mode === 'mock' ? (
            <Inbox key={user.id} userId={user.id} postId={postId} conversationId={conversationId} />
          ) : (
            <RestInbox
              key={`${user.id}:${postId ?? ''}:${conversationId ?? ''}`}
              client={client}
              userId={user.id}
              postId={postId}
              conversationId={conversationId}
            />
          )
        ) : (
          <div className={styles.page}>
            <h1>Tin nhắn</h1>
            <section className={styles.restricted}>
              <h2>Tin nhắn dành cho sinh viên đã xác thực</h2>
              {user.role === 'USER' && user.verificationStatus !== 'SUSPENDED' && (
                <Link href="/verification" className={marketplaceStyles.primaryLink}>
                  Xem hồ sơ xác thực
                </Link>
              )}
            </section>
          </div>
        ))}
    </MarketplaceShell>
  );
}
