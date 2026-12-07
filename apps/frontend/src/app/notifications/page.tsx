import React from 'react';
import type { Metadata } from 'next';
import { NotificationsPage } from '../../features/notifications/components/notifications-page';

export const metadata: Metadata = {
  title: 'Thông báo | Campus Marketplace',
  robots: { index: false, follow: false },
};

export default function Page() {
  return <NotificationsPage />;
}
