import type { VerificationStatus } from '../auth/types';

export interface ChatPageQuery {
  page?: number;
  limit?: number;
}

export interface ChatMember {
  id: string;
  displayName: string;
  verificationStatus: VerificationStatus;
  reputationScore?: number;
  province?: string;
}

export interface ChatConversation {
  id: string;
  postId: string;
  status: 'OPEN' | 'ARCHIVED';
  members: ChatMember[];
  lastMessageAt?: string;
  createdAt: string;
  canSend: boolean;
}

export interface ChatAttachment {
  id: string;
  fileName?: string | null;
  mimeType: string;
  sizeBytes: number;
  status: 'ACTIVE' | 'EXPIRED' | 'DELETED';
  downloadUrl?: string | null;
  expiresAt: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  type: 'TEXT' | 'ATTACHMENT';
  content: string | null;
  attachment?: ChatAttachment;
  createdAt: string;
  expiresAt: string;
}
