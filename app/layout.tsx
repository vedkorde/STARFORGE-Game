import type { Metadata, Viewport } from 'next';
import { Unbounded, Chakra_Petch } from 'next/font/google';
import './globals.css';

const display = Unbounded({ subsets: ['latin'], variable: '--f-display', weight: ['500', '700'] });
const body = Chakra_Petch({ subsets: ['latin'], variable: '--f-body', weight: ['400', '500', '600'] });

export const metadata: Metadata = {
  title: 'STARFORGE — TECHNEX 2026',
  description: 'A fast space shooter. Fly through six sectors, beat the bosses and climb the record board.',
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#05060f' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={`${display.variable} ${body.variable}`}>{children}</body>
    </html>
  );
}
