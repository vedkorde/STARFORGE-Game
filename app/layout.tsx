import type { Metadata, Viewport } from 'next';
import './globals.css';

// Fonts (Unbounded, Chakra Petch, Archivo) are loaded in globals.css,
// so the build no longer downloads fonts from Google with next/font.

export const metadata: Metadata = {
  title: 'STARFORGE — TECHNEX 2026',
  description: 'A fast space shooter. Fly through six sectors, beat the bosses and climb the record board.',
  icons: {
    icon: '/favicon.png',
    shortcut: '/favicon.png',
    apple: '/favicon.png',
  },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#05060f' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
      </head>
      <body>{children}</body>
    </html>
  );
}