import { ApiClient, ApiError } from '../../services/api';

export interface Notification {
  id: string;
  type: string;
  title: string;
  content: string;
  referenceType?: string | null;
  referenceId?: string;
  isRead: boolean;
  createdAt: string;
}

export function readNotification(value: unknown): Notification {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalidNotification();
  const { id, type, title, content, referenceType, referenceId, isRead, createdAt } =
    value as Record<string, unknown>;
  if (
    typeof id !== 'string' || !id || typeof type !== 'string' ||
    typeof title !== 'string' || typeof content !== 'string' ||
    (referenceType != null && typeof referenceType !== 'string') ||
    (referenceId !== undefined && typeof referenceId !== 'string') ||
    typeof isRead !== 'boolean' || typeof createdAt !== 'string' ||
    !Number.isFinite(Date.parse(createdAt))
  ) throw invalidNotification();
  return { id, type, title, content, referenceType, referenceId, isRead, createdAt };
}

function invalidNotification() {
  return new ApiError('Invalid notification response', 200, 'INVALID_RESPONSE_DATA');
}

export function createNotificationsApi(client: ApiClient) {
  return {
    async listNotifications(page: number, unread: boolean, signal?: AbortSignal) {
      const query = new URLSearchParams({ page: String(page), limit: '20' });
      if (unread) query.set('isRead', 'false');
      const result = await client.requestPaginated<unknown>(`/me/notifications?${query}`, {
        method: 'GET', cache: 'no-store', signal,
      });
      const data = result.data.map(readNotification);
      if (unread && data.some((item) => item.isRead)) throw invalidNotification();
      return { ...result, data };
    },
    async markNotificationRead(id: string, signal?: AbortSignal) {
      const result = readNotification(await client.request<unknown>(
        `/me/notifications/${encodeURIComponent(id)}/read`, { method: 'PATCH', signal },
      ));
      if (result.id.toLowerCase() !== id.toLowerCase() || !result.isRead) {
        throw invalidNotification();
      }
      return result;
    },
  };
}
