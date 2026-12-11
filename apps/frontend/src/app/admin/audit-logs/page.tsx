import React from 'react';
import type { Metadata } from 'next';
import { AdminAuditLogsPage } from '../../../features/marketplace/components/admin-audit-logs-page';

export const metadata: Metadata = {
  title: 'Nhật ký kiểm toán | Campus Marketplace',
  robots: { index: false, follow: false },
};

export default function Page() {
  return <AdminAuditLogsPage />;
}
