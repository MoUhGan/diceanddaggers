import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { AppShell } from './_components/app-shell';
import './globals.css';

export const metadata: Metadata = {
  title: 'Dice & Daggers',
  description: 'A private virtual tabletop for our campaigns.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
