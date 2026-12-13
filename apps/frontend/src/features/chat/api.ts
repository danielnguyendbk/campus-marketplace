import { ApiError, type ApiClient } from '../../services/api';
import { chatAttachmentMimeTypes } from './mock-conversations';
import type {
  ChatAttachment,
  ChatConversation,
  ChatMember,
  ChatMessage,
  ChatPageQuery,
} from './types';

const conversationsPath = '/conversations';
const attachmentDownloadTypes = [...chatAttachmentMimeTypes, 'application/octet-stream'] as const;

function invalidChatResponse(): ApiError {
  return new ApiError('Invalid chat response', 200, 'INVALID_RESPONSE_DATA');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isDateTime(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function isOptionalText(value: unknown): value is string | null | undefined {
  return value == null || typeof value === 'string';
}

function readMember(value: unknown): ChatMember {
  if (!isRecord(value)) throw invalidChatResponse();
  const { id, displayName, verificationStatus, reputationScore, province } = value;
  if (
    typeof id !== 'string' ||
    typeof displayName !== 'string' ||
    (verificationStatus !== 'PENDING' &&
      verificationStatus !== 'APPROVED' &&
      verificationStatus !== 'REJECTED' &&
      verificationStatus !== 'SUSPENDED') ||
    (reputationScore !== undefined && typeof reputationScore !== 'number') ||
    (province !== undefined && typeof province !== 'string')
  ) {
    throw invalidChatResponse();
  }
  return { id, displayName, verificationStatus, reputationScore, province };
}

function readConversation(value: unknown): ChatConversation {
  if (!isRecord(value)) throw invalidChatResponse();
  const { id, postId, status, members, lastMessageAt, createdAt, canSend } = value;
  if (
    typeof id !== 'string' ||
    typeof postId !== 'string' ||
    (status !== 'OPEN' && status !== 'ARCHIVED') ||
    !Array.isArray(members) ||
    (lastMessageAt !== undefined && !isDateTime(lastMessageAt)) ||
    !isDateTime(createdAt) ||
    typeof canSend !== 'boolean'
  ) {
    throw invalidChatResponse();
  }
  return { id, postId, status, members: members.map(readMember), lastMessageAt, createdAt, canSend };
}

function readAttachment(value: unknown): ChatAttachment {
  if (!isRecord(value)) throw invalidChatResponse();
  const { id, fileName, mimeType, sizeBytes, status, downloadUrl, expiresAt } = value;
  if (
    typeof id !== 'string' ||
    !isOptionalText(fileName) ||
    typeof mimeType !== 'string' ||
    typeof sizeBytes !== 'number' ||
    !Number.isSafeInteger(sizeBytes) ||
    sizeBytes < 0 ||
    (status !== 'ACTIVE' && status !== 'EXPIRED' && status !== 'DELETED') ||
    !isOptionalText(downloadUrl) ||
    !isDateTime(expiresAt)
  ) {
    throw invalidChatResponse();
  }
  return { id, fileName, mimeType, sizeBytes, status, downloadUrl, expiresAt };
}

export function readChatMessage(value: unknown, expectedConversationId: string): ChatMessage {
  if (!isRecord(value)) throw invalidChatResponse();
  const { id, conversationId, senderId, type, content, attachment, createdAt, expiresAt } = value;
  if (
    typeof id !== 'string' ||
    typeof conversationId !== 'string' ||
    conversationId.toLowerCase() !== expectedConversationId.toLowerCase() ||
    typeof senderId !== 'string' ||
    (type !== 'TEXT' && type !== 'ATTACHMENT') ||
    !isOptionalText(content) ||
    !isDateTime(createdAt) ||
    !isDateTime(expiresAt)
  ) {
    throw invalidChatResponse();
  }
  return {
    id,
    conversationId,
    senderId,
    type,
    content: content ?? null,
    attachment: attachment === undefined ? undefined : readAttachment(attachment),
    createdAt,
    expiresAt,
  };
}

function withPagination(path: string, { page, limit }: ChatPageQuery): string {
  const params = new URLSearchParams();
  if (page !== undefined) params.set('page', String(page));
  if (limit !== undefined) params.set('limit', String(limit));
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

function messagesPath(conversationId: string): string {
  return `${conversationsPath}/${encodeURIComponent(conversationId)}/messages`;
}

export function createChatApi(client: ApiClient) {
  return {
    async openConversation(postId: string, signal?: AbortSignal): Promise<ChatConversation> {
      const data = await client.request<unknown>(conversationsPath, {
        method: 'POST',
        body: JSON.stringify({ postId }),
        signal,
      });
      const conversation = readConversation(data);
      if (conversation.postId.toLowerCase() !== postId.toLowerCase()) throw invalidChatResponse();
      return conversation;
    },
    async listConversations(pagination: ChatPageQuery = {}, signal?: AbortSignal) {
      const page = await client.requestPaginated<unknown>(
        withPagination(conversationsPath, pagination),
        { method: 'GET', cache: 'no-store', signal },
      );
      return { ...page, data: page.data.map(readConversation) };
    },
    async listMessages(
      conversationId: string,
      pagination: ChatPageQuery = {},
      signal?: AbortSignal,
    ) {
      const page = await client.requestPaginated<unknown>(
        withPagination(messagesPath(conversationId), pagination),
        { method: 'GET', cache: 'no-store', signal },
      );
      return { ...page, data: page.data.map((message) => readChatMessage(message, conversationId)) };
    },
    async sendTextMessage(
      conversationId: string,
      content: string,
      signal?: AbortSignal,
    ): Promise<ChatMessage> {
      const data = await client.request<unknown>(messagesPath(conversationId), {
        method: 'POST',
        body: JSON.stringify({ content }),
        signal,
      });
      const message = readChatMessage(data, conversationId);
      if (message.type !== 'TEXT') throw invalidChatResponse();
      return message;
    },
    async sendAttachment(
      conversationId: string,
      file: File,
      signal?: AbortSignal,
    ): Promise<ChatMessage> {
      const body = new FormData();
      body.append('file', file);
      const data = await client.request<unknown>(
        `${conversationsPath}/${encodeURIComponent(conversationId)}/attachments`,
        { method: 'POST', body, signal },
      );
      const message = readChatMessage(data, conversationId);
      if (message.type !== 'ATTACHMENT' || !message.attachment) throw invalidChatResponse();
      return message;
    },
    downloadAttachment(
      conversationId: string,
      attachmentId: string,
      downloadUrl?: string | null,
      signal?: AbortSignal,
    ): Promise<Blob> {
      const endpoint = `${conversationsPath}/${encodeURIComponent(conversationId)}/attachments/${encodeURIComponent(attachmentId)}/content`;
      return client.requestPrivateAttachment(
        downloadUrl,
        endpoint,
        attachmentDownloadTypes,
        signal,
      );
    },
  };
}
