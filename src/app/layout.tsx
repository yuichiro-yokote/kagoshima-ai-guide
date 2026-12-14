import type { Metadata } from "next";
import { Noto_Sans_JP } from "next/font/google";
import "./globals.css";

// 日本語の本文用。可変フォント（太さ400/500/700を使用）。CJKは分割配信されるのでプリロードしない
const notoSansJP = Noto_Sans_JP({
  variable: "--font-noto-sans-jp",
  subsets: ["latin"],
  display: "swap",
  preload: false,
});

const SITE_NAME = "かごしまAIガイド";
const SITE_DESCRIPTION = "鹿児島市内の観光・食事・移動を、地図とあわせて相談できるガイド";

export const metadata: Metadata = {
  metadataBase: new URL("https://kagoshima-ai-guide.vercel.app"),
  title: SITE_NAME,
  description: SITE_DESCRIPTION,
  openGraph: {
    title: SITE_NAME,
    description: SITE_DESCRIPTION,
    siteName: SITE_NAME,
    locale: "ja_JP",
    type: "website",
  },
  // 画像は app/opengraph-image.jpg（og:image と twitter:image の両方に使われる）
  twitter: {
    card: "summary_large_image",
    title: SITE_NAME,
    description: SITE_DESCRIPTION,
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ja" className={`${notoSansJP.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
