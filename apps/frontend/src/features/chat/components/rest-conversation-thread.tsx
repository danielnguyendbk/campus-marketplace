'use client';

import React, { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../../services/api';
import type { AuthApi } from '../../auth/api';
import { marketplaceError } from '../../marketplace/api';
import marketplaceStyles from '../../marketplace/marketplace.module.css';
import type { PostDetail } from '../../posts/types';
import type { ChatConversation, ChatMessage } from '../types';
import { ConversationThread, type ConversationView, type SendDraft } from './conversation-thread';
import styles from './chat.module.css';

const messagePageSize = 20;
const chatDateTime = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' });

export function formatChatTime(value: string): string {
  return chatDateTime.format(new Date(value));
}

export function conversationParticipant(conversation: ChatConversation, userId: string): string {
  return (
    conversation.members.find((member) => member.id.toLowerCase() !== userId.toLowerCase())
      ?.displayName ?? 'Người dùng'
  );
}

export function conversationHref(conversationId: string): string {
  return `/messages?conversation=${encodeURIComponent(conversationId)}`;
}

export function handleChatError(client: AuthApi, error: unknown): string | undefined {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      client.clearSession();
      return;
    }
    if (error.code === 'CONVERSATION_NOT_FOUND' || error.code === 'POST_NOT_FOUND') {
      return error.message;
    }
    if (error.status === 413) return 'Tệp vượt quá giới hạn 10 MB.';
    if (error.status === 415) return 'Định dạng tệp này chưa được hỗ trợ.';
  }
  return marketplaceError(error);
}

type MessageHistory =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; messages: ChatMessage[]; oldestPage: number };

function mergeMessages(first: ChatMessage[], second: ChatMessage[]): ChatMessage[] {
  return [...new Map([...first, ...second].map((message) => [message.id, message])).values()];
}

export function messageView(
  message: ChatMessage,
  userId: string,
  client?: AuthApi,
): ConversationView['messages'][number] {
  const common = {
    id: message.id,
    sender: message.senderId.toLowerCase() === userId.toLowerCase() ? 'self' : 'other',
    time: formatChatTime(message.createdAt),
  } as const;
  if (message.type === 'TEXT') {
    return { ...common, type: 'TEXT', text: message.content, expiresAt: message.expiresAt };
  }
  const attachment = message.attachment;
  const attachmentId = attachment?.id;
  const canDownload = Boolean(client && attachmentId && attachment?.status === 'ACTIVE');
  return {
    ...common,
    type: 'ATTACHMENT',
    attachment: {
      fileName: attachment?.fileName ?? 'Tệp đính kèm',
      mimeType: attachment?.mimeType,
      sizeBytes: attachment?.sizeBytes,
      status: attachment?.status,
      expiresAt: attachment?.expiresAt ?? message.expiresAt,
      onDownload: canDownload
        ? async () => {
            try {
              return await client!.downloadAttachment(
                message.conversationId,
                attachmentId!,
                attachment?.downloadUrl,
              );
            } catch (error) {
              if (error instanceof ApiError && error.status === 401) {
                client!.clearSession();
              }
              throw error;
            }
          }
        : undefined,
    },
  };
}

export function RestConversationThread({
  client,
  conversation,
  userId,
  actions,
}: {
  client: AuthApi;
  conversation: ChatConversation;
  userId: string;
  actions?: React.ReactNode;
}) {
  const { id, postId } = conversation;
  const [history, setHistory] = useState<MessageHistory>({ kind: 'loading' });
  const [post, setPost] = useState<PostDetail>();
  const [attempt, setAttempt] = useState(0);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string>();
  const [sendError, setSendError] = useState<string>();
  const [sending, setSending] = useState(false);
  const [sendLocked, setSendLocked] = useState(false);
  const olderRequest = useRef<AbortController | null>(null);
  const sendRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void client.getPostDetail(postId, controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) setPost(value);
      },
      (error: unknown) => {
        if (!controller.signal.aborted && error instanceof ApiError && error.status === 401) {
          client.clearSession();
        }
      },
    );
    return () => controller.abort();
  }, [client, postId]);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const first = await client.listMessages(id, { limit: messagePageSize }, controller.signal);
        if (controller.signal.aborted) return;
        const newestPage = Math.max(first.meta.totalPages, 1);
        const latest =
          newestPage === 1
            ? first
            : await client.listMessages(
                id,
                { page: newestPage, limit: messagePageSize },
                controller.signal,
              );
        if (!controller.signal.aborted) {
          setHistory({ kind: 'ready', messages: latest.data, oldestPage: latest.meta.page });
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        const message = handleChatError(client, error);
        if (message) setHistory({ kind: 'error', message });
      }
    })();
    return () => {
      controller.abort();
      olderRequest.current?.abort();
      olderRequest.current = null;
    };
  }, [attempt, client, id]);

  useEffect(() => {
    return client.subscribeConversationMessages(id, (incoming) => {
      setHistory((current) =>
        current.kind === 'ready'
          ? { ...current, messages: mergeMessages(current.messages, [incoming]) }
          : current,
      );
    });
  }, [client, id]);

  useEffect(
    () => () => {
      sendRequest.current?.abort();
      sendRequest.current = null;
    },
    [client, id],
  );

  async function loadOlder() {
    if (history.kind !== 'ready' || history.oldestPage <= 1 || olderRequest.current) return;
    const controller = new AbortController();
    olderRequest.current = controller;
    setOlderError(undefined);
    setLoadingOlder(true);
    try {
      const page = await client.listMessages(
        id,
        { page: history.oldestPage - 1, limit: messagePageSize },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setHistory((current) =>
        current.kind === 'ready'
          ? {
              kind: 'ready',
              messages: mergeMessages(page.data, current.messages),
              oldestPage: page.meta.page,
            }
          : current,
      );
    } catch (error) {
      if (!controller.signal.aborted) setOlderError(handleChatError(client, error));
    } finally {
      if (olderRequest.current === controller) {
        olderRequest.current = null;
        setLoadingOlder(false);
      }
    }
  }

  function reloadHistory() {
    setOlderError(undefined);
    setHistory({ kind: 'loading' });
    setAttempt((current) => current + 1);
  }

  const sendDraft: SendDraft = async (text, file, markSent) => {
    const content = text.trim();
    if ((!content && !file) || !conversation.canSend || sendLocked || sendRequest.current) return;
    const controller = new AbortController();
    sendRequest.current = controller;
    setSendError(undefined);
    setSending(true);
    function appendSentMessage(sent: ChatMessage) {
      setHistory((current) =>
        current.kind === 'ready'
          ? { ...current, messages: mergeMessages(current.messages, [sent]) }
          : current,
      );
    }
    try {
      if (content) {
        const sent = await client.sendTextMessage(id, content, controller.signal);
        if (controller.signal.aborted) return;
        appendSentMessage(sent);
        markSent('text');
      }
      if (file) {
        const sent = await client.sendAttachment(id, file, controller.signal);
        if (controller.signal.aborted) return;
        appendSentMessage(sent);
        markSent('file');
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      if (
        error instanceof ApiError &&
        ['CONVERSATION_CLOSED', 'POST_NOT_ACTIVE', 'RECIPIENT_SUSPENDED'].includes(error.code)
      ) {
        setSendLocked(true);
      }
      setSendError(handleChatError(client, error));
    } finally {
      if (sendRequest.current === controller) {
        sendRequest.current = null;
        setSending(false);
      }
    }
  };

  const view: ConversationView = {
    id,
    participant: conversationParticipant(conversation, userId),
    status: conversation.status,
    canSend: conversation.canSend && !sendLocked,
    listing: {
      id: postId,
      title: post?.title,
      status: post?.status,
      price: post?.postType === 'SELL' ? post.sellDetail.price : undefined,
      condition: post?.postType === 'SELL' ? post.sellDetail.condition : undefined,
      imageUrl: post?.images[0]?.url,
    },
    messages:
      history.kind === 'ready'
        ? history.messages.map((item) => messageView(item, userId, client))
        : [],
  };

  return (
    <ConversationThread
      userId={userId}
      conversation={view}
      demo={false}
      historyReady={history.kind === 'ready'}
      onSend={sendDraft}
      actions={actions}
      historyActions={
        <div className={styles.conversationListHeader}>
          {history.kind === 'loading' ? (
            <p role="status">Đang tải lịch sử tin nhắn…</p>
          ) : (
            <>
              {history.kind === 'error' && <p role="alert">{history.message}</p>}
              {olderError && <p role="alert">{olderError}</p>}
              {sendError && <p role="alert">{sendError}</p>}
              {history.kind === 'ready' && history.oldestPage > 1 && (
                <button
                  className={marketplaceStyles.textButton}
                  type="button"
                  disabled={loadingOlder || sending}
                  onClick={loadOlder}
                >
                  {loadingOlder ? 'Đang tải tin cũ…' : 'Xem tin cũ hơn'}
                </button>
              )}
              <button
                className={marketplaceStyles.textButton}
                type="button"
                disabled={loadingOlder || sending}
                onClick={reloadHistory}
              >
                Tải lại lịch sử
              </button>
            </>
          )}
        </div>
      }
    />
  );
}
