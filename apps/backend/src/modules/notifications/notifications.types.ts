export interface NotificationDto {
  id: string;
  type: string;
  title: string;
  content: string;
  referenceType: string | null;
  referenceId?: string;
  isRead: boolean;
  createdAt: string;
}

export interface NotificationRow {
  id: string;
  recipient_id: string;
  type: string;
  title: string;
  content: string;
  reference_type: string | null;
  reference_id: string | null;
  is_read: boolean;
  created_at: Date | string;
}

