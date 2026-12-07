import React from 'react';
import type { Metadata } from 'next';
import { AdminUsersPage } from '../../../features/marketplace/components/admin-users-page';

export const metadata: Metadata = {
  title: 'Quản lý tài khoản | Campus Marketplace',
  robots: { index: false, follow: false },
};

export default function Page() {
  return <AdminUsersPage />;
}
