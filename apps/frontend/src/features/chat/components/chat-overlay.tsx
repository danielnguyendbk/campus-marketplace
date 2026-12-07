'use client';

import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { authApi, type AuthApi } from '../../auth/api';
import { canPublishMarketplacePosts } from '../../auth/types';
import { useSession } from '../../auth/use-session';
import {
  getMockConversations,
  sendMockMessage,
  type MockConversation,
} from '../mock-conversations';
import { Avatar, ConversationThread } from './conversation-thread';
import {
  conversationHref,
  conversationParticipant,
  handleChatError,
  RestConversationThread,
} from './rest-conversation-thread';
import type { ChatConversation } from '../types';
import marketplaceStyles from '../../marketplace/marketplace.module.css';
import styles from './chat.module.css';

type OpenChat = (
  target: string | ChatConversation | { postId: string },
  event: React.MouseEvent<HTMLAnchorElement>,
  returnFocus?: HTMLElement | null,
) => void;

type ChatPopup = { userId: string; minimized: boolean } & (
  | { kind: 'demo'; conversation: MockConversation }
  | { kind: 'live'; conversation: ChatConversation }
  | { kind: 'opening'; postId: string; error?: string }
);
const ChatOverlayContext = createContext<OpenChat | undefined>(undefined);
const compactViewport = '(max-width: 760px)';

export function useOpenChat() {
  return useContext(ChatOverlayContext);
}

export function ChatOverlayProvider({
  children,
  client = authApi,
}: {
  children: React.ReactNode;
  client?: AuthApi;
}) {
  const user = useSession(client)?.user;
  const pathname = usePathname();
  const [popup, setPopup] = useState<ChatPopup>();
  const [attempt, setAttempt] = useState(0);
  const opener = useRef<HTMLElement | null>(null);
  const minimizedButton = useRef<HTMLButtonElement>(null);
  const canShow = Boolean(
    pathname &&
    canPublishMarketplacePosts(user) &&
    !['/messages', '/login', '/register', '/admin'].includes(pathname) &&
    !pathname.startsWith('/admin/'),
  );
  const pendingPostId =
    canShow && popup?.userId === user?.id && popup?.kind === 'opening' ? popup.postId : undefined;
  const userId = user?.id;

  useEffect(() => {
    if (popup && (!canShow || popup.userId !== user?.id)) setPopup(undefined);
  }, [canShow, popup, user?.id]);

  useEffect(() => {
    if (popup?.minimized) minimizedButton.current?.focus();
  }, [popup?.minimized]);

  useEffect(() => {
    if (!pendingPostId || !userId) return;
    const controller = new AbortController();
    void client.openConversation(pendingPostId, controller.signal).then(
      (conversation) => {
        if (!controller.signal.aborted) {
          setPopup({ kind: 'live', userId, conversation, minimized: false });
        }
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        const message = handleChatError(client, error);
        if (message) {
          setPopup({
            kind: 'opening',
            userId,
            postId: pendingPostId,
            error: message,
            minimized: false,
          });
        }
      },
    );
    return () => controller.abort();
  }, [attempt, client, pendingPostId, userId]);

  const openChat: OpenChat = (target, event, returnFocus) => {
    if (
      !user ||
      !canShow ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey ||
      window.matchMedia?.(compactViewport).matches
    )
      return;

    const next = { userId: user.id, minimized: false };
    if (typeof target === 'string') {
      const conversation = getMockConversations(user.id).find(({ id }) => id === target);
      if (!conversation || client.mode !== 'mock') return;
      setPopup({ ...next, kind: 'demo', conversation });
    } else if ('id' in target) {
      setPopup({ ...next, kind: 'live', conversation: target });
    } else {
      if (pendingPostId !== target.postId)
        setPopup({ ...next, kind: 'opening', postId: target.postId });
    }
    event.preventDefault();
    opener.current = returnFocus ?? event.currentTarget;
  };

  function closeChat() {
    setPopup(undefined);
    if (opener.current?.isConnected) opener.current.focus();
  }

  const participant =
    popup?.kind === 'demo'
      ? popup.conversation.participant
      : popup?.kind === 'live'
        ? conversationParticipant(popup.conversation, popup.userId)
        : undefined;
  const actions = popup && popup.kind !== 'opening' && (
    <div className={styles.floatingActions}>
      <Link
        className={styles.floatingAction}
        href={conversationHref(popup.conversation.id)}
        aria-label="Mở rộng trong hộp thư"
        title="Mở rộng trong hộp thư"
        onClick={() => setPopup(undefined)}
      >
        ↗
      </Link>
      <button
        className={styles.floatingAction}
        type="button"
        aria-label="Thu gọn cửa sổ chat"
        title="Thu gọn cửa sổ chat"
        onClick={() => setPopup({ ...popup, minimized: true })}
      >
        −
      </button>
      <button
        className={styles.floatingAction}
        type="button"
        aria-label="Đóng cửa sổ chat"
        title="Đóng cửa sổ chat"
        onClick={closeChat}
      >
        ×
      </button>
    </div>
  );

  return (
    <ChatOverlayContext.Provider value={openChat}>
      {children}
      {canShow && popup && popup.userId === user?.id && (
        <aside
          className={styles.floatingChat}
          data-minimized={popup.minimized}
          aria-label={participant ? `Trò chuyện nhanh với ${participant}` : 'Trò chuyện nhanh'}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
            event.stopPropagation();
            closeChat();
          }}
        >
          {popup.minimized && participant ? (
            <div className={styles.minimizedChat}>
              <button
                type="button"
                ref={minimizedButton}
                className={styles.restoreChat}
                aria-label={`Tiếp tục chat với ${participant}`}
                onClick={() => setPopup({ ...popup, minimized: false })}
              >
                <Avatar name={participant} />
                <span>{participant}</span>
              </button>
              <button
                className={styles.floatingAction}
                type="button"
                aria-label="Đóng cửa sổ chat"
                onClick={closeChat}
              >
                ×
              </button>
            </div>
          ) : popup.kind === 'opening' ? (
            <div className={styles.conversationListHeader}>
              <button
                type="button"
                className={styles.floatingAction}
                aria-label="Đóng cửa sổ chat"
                onClick={closeChat}
              >
                ×
              </button>
              {popup.error ? (
                <>
                  <p role="alert">{popup.error}</p>
                  <button
                    type="button"
                    className={marketplaceStyles.textButton}
                    onClick={() => {
                      setPopup({ ...popup, error: undefined });
                      setAttempt((current) => current + 1);
                    }}
                  >
                    Thử mở lại hội thoại
                  </button>
                </>
              ) : (
                <p role="status">Đang mở hội thoại…</p>
              )}
            </div>
          ) : popup.kind === 'live' ? (
            <RestConversationThread
              key={popup.conversation.id}
              client={client}
              userId={popup.userId}
              conversation={popup.conversation}
              actions={actions}
            />
          ) : (
            <ConversationThread
              key={popup.conversation.id}
              userId={popup.userId}
              conversation={popup.conversation}
              onSend={(message, file) => {
                const conversation = sendMockMessage(
                  popup.userId,
                  popup.conversation.id,
                  message,
                  file,
                ).find(({ id }) => id === popup.conversation.id);
                if (conversation) setPopup({ ...popup, conversation });
              }}
              actions={actions}
            />
          )}
        </aside>
      )}
    </ChatOverlayContext.Provider>
  );
}
