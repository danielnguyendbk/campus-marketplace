import { io } from 'socket.io-client';
import type { AuthSession } from '../auth/types';
import { readChatMessage } from '../chat/api';
import type { ChatMessage } from '../chat/types';
import { readNotification, type Notification } from '../notifications/api';

export interface RealtimeReportUpdated {
  reportId: string;
  status: string;
  updatedAt: string;
  message?: string;
}

export interface RealtimeSocketLike {
  readonly connected?: boolean;
  on(event: string, listener: (...args: unknown[]) => void): void;
  off?(event: string, listener: (...args: unknown[]) => void): void;
  emit(event: string, payload: unknown): void;
  disconnect(): void;
}

export type RealtimeSocketFactory = (
  origin: string,
  options: { path: string; token: string },
) => RealtimeSocketLike;

const defaultSocketFactory: RealtimeSocketFactory = (origin, { path, token }) =>
  io(origin, {
    path,
    auth: { token },
    transports: ['websocket', 'polling'],
  });

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function resolveSocketOrigin(baseUrl: string): string | null {
  try {
    const base = new URL(
      baseUrl,
      typeof window === 'undefined' ? 'http://localhost' : window.location.origin,
    );
    return base.origin;
  } catch {
    return null;
  }
}

export function createRealtimeClient({
  baseUrl,
  enabled,
  socketFactory,
  onSessionRevoked,
}: {
  baseUrl: string;
  enabled: boolean;
  socketFactory?: RealtimeSocketFactory;
  onSessionRevoked: (code: string) => void;
}) {
  const factory = socketFactory ?? (enabled ? defaultSocketFactory : undefined);
  let session: AuthSession | null = null;
  let socket: RealtimeSocketLike | null = null;
  let connectedToken: string | null = null;

  const conversationRooms = new Map<
    string,
    { id: string; listeners: Set<(message: ChatMessage) => void> }
  >();
  const notificationListeners = new Set<(notification: Notification) => void>();
  const reportListeners = new Set<(payload: RealtimeReportUpdated) => void>();

  function hasAnySubscriber(): boolean {
    return (
      conversationRooms.size > 0 ||
      notificationListeners.size > 0 ||
      reportListeners.size > 0
    );
  }

  function isEligible(current: AuthSession | null): current is AuthSession {
    if (!current || !current.accessToken) return false;
    return current.user.verificationStatus === 'APPROVED' || current.user.role === 'ADMIN';
  }

  function joinAllRooms(targetSocket: RealtimeSocketLike) {
    for (const room of conversationRooms.values()) {
      targetSocket.emit('join_conversation', { conversationId: room.id });
    }
  }

  function disconnectSocket() {
    if (!socket) return;
    socket.disconnect();
    socket = null;
    connectedToken = null;
  }

  function ensureConnection() {
    if (!factory || !isEligible(session) || !hasAnySubscriber()) {
      disconnectSocket();
      return;
    }

    if (socket && connectedToken === session.accessToken) {
      return;
    }

    disconnectSocket();
    const origin = resolveSocketOrigin(baseUrl);
    if (!origin) return;

    const token = session.accessToken;
    const nextSocket = factory(origin, { path: '/ws', token });
    socket = nextSocket;
    connectedToken = token;

    nextSocket.on('connect', () => {
      if (socket === nextSocket) joinAllRooms(nextSocket);
    });

    nextSocket.on('connected', () => {
      if (socket === nextSocket) joinAllRooms(nextSocket);
    });

    nextSocket.on('message.created', (payload: unknown) => {
      if (!isRecord(payload) || typeof payload.conversationId !== 'string') return;
      const room = conversationRooms.get(payload.conversationId.toLowerCase());
      if (!room) return;
      try {
        const message = readChatMessage(payload.message, room.id);
        for (const listener of room.listeners) listener(message);
      } catch {
        // Ignore malformed server payload rather than crashing live UI.
      }
    });

    nextSocket.on('notification.created', (payload: unknown) => {
      if (!isRecord(payload)) return;
      try {
        const notification = readNotification({
          ...payload,
          referenceId: typeof payload.referenceId === 'string' ? payload.referenceId : undefined,
          isRead: typeof payload.isRead === 'boolean' ? payload.isRead : false,
        });
        for (const listener of notificationListeners) listener(notification);
      } catch {
        // Ignore malformed notification payload.
      }
    });

    nextSocket.on('report.updated', (payload: unknown) => {
      if (!isRecord(payload)) return;
      const { reportId, status, updatedAt, message } = payload;
      if (
        typeof reportId !== 'string' ||
        !reportId ||
        typeof status !== 'string' ||
        typeof updatedAt !== 'string'
      ) {
        return;
      }
      const event: RealtimeReportUpdated = {
        reportId,
        status,
        updatedAt,
        message: typeof message === 'string' ? message : undefined,
      };
      for (const listener of reportListeners) listener(event);
    });

    nextSocket.on('error', (payload: unknown) => {
      if (!isRecord(payload) || typeof payload.code !== 'string') return;
      if (payload.code === 'UNAUTHORIZED' || payload.code === 'ACCOUNT_SUSPENDED') {
        onSessionRevoked(payload.code);
      }
    });
  }

  return {
    syncSession(nextSession: AuthSession | null) {
      session = nextSession;
      ensureConnection();
    },
    subscribeConversationMessages(
      conversationId: string,
      listener: (message: ChatMessage) => void,
    ): () => void {
      const key = conversationId.toLowerCase();
      let room = conversationRooms.get(key);
      const isNewRoom = !room;
      if (!room) {
        room = { id: conversationId, listeners: new Set() };
        conversationRooms.set(key, room);
      }
      room.listeners.add(listener);
      ensureConnection();
      if (isNewRoom && socket?.connected) {
        socket.emit('join_conversation', { conversationId: room.id });
      }

      return () => {
        const currentRoom = conversationRooms.get(key);
        if (!currentRoom) return;
        currentRoom.listeners.delete(listener);
        if (currentRoom.listeners.size === 0) {
          conversationRooms.delete(key);
          if (socket?.connected) {
            socket.emit('leave_conversation', { conversationId: currentRoom.id });
          }
          if (!hasAnySubscriber()) {
            disconnectSocket();
          }
        }
      };
    },
    subscribeNotifications(listener: (notification: Notification) => void): () => void {
      notificationListeners.add(listener);
      ensureConnection();
      return () => {
        notificationListeners.delete(listener);
        if (!hasAnySubscriber()) {
          disconnectSocket();
        }
      };
    },
    subscribeReportUpdates(listener: (payload: RealtimeReportUpdated) => void): () => void {
      reportListeners.add(listener);
      ensureConnection();
      return () => {
        reportListeners.delete(listener);
        if (!hasAnySubscriber()) {
          disconnectSocket();
        }
      };
    },
  };
}
