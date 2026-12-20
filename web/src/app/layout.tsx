import type { Metadata, Viewport } from 'next';
import { Plus_Jakarta_Sans } from 'next/font/google';
import './globals.css';
import { Navbar } from '@/components/Navbar';
import { TTSProvider } from '@/components/TTSProvider';

const jakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-jakarta',
});

export const metadata: Metadata = {
  title: 'Voice Coach — Speech & Fluency Studio',
  description:
    'Spoken English coaching with live speech recognition, instant grammar feedback, and audio shadowing.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: dark)', color: '#0a0a0b' },
    { media: '(prefers-color-scheme: light)', color: '#faf9f6' },
  ],
};

/**
 * Applies the saved theme before first paint. `?theme=dark|light` exists so
 * the design can be inspected without changing the visitor's preference.
 */
const themeBootScript = `(function(){try{var params=new URLSearchParams(window.location.search);var query=params.get('theme');var stored=localStorage.getItem('vc_theme');var theme=(query==='light'||query==='dark')?query:(stored==='light'||stored==='dark')?stored:(window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark');document.documentElement.dataset.theme=theme;}catch(error){document.documentElement.dataset.theme='dark';}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={jakarta.variable}
      data-scroll-behavior="smooth"
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBootScript }} />
      </head>
      <body className="flex min-h-screen flex-col bg-ground font-sans text-ink antialiased">
        <TTSProvider>
          <Navbar />
          <main className="relative flex flex-1 flex-col pb-24 md:pb-8">
            {children}
          </main>
        </TTSProvider>
      </body>
    </html>
  );
}
