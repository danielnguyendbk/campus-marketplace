import React from 'react';
import type { Metadata } from 'next';
import { Be_Vietnam_Pro } from 'next/font/google';
import { ChatOverlayProvider } from '../features/chat/components/chat-overlay';
import './App.css';

const beVietnamPro = Be_Vietnam_Pro({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '600', '700', '800'],
  display: 'swap',
  variable: '--font-be-vietnam-pro',
});

export const metadata: Metadata = {
  title: 'Campus Marketplace',
  description: 'Nền tảng mua bán & tìm kiếm đồ dùng sinh viên nội bộ',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi" className={`${beVietnamPro.className} ${beVietnamPro.variable}`}>
      <body>
        <ChatOverlayProvider>{children}</ChatOverlayProvider>
      </body>
    </html>
  );
}
