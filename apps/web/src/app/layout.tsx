import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { AppearancePreferencesProvider } from "../features/opening/settings/appearance-preferences";
import { appearanceBootstrap, THEME_COLORS } from "../features/opening/settings/appearance-bootstrap";
import { ToastProvider } from "@aistudy/ui";
import "@blocknote/core/style.css";
import "./tailwind.css";

export const metadata: Metadata = {
  title: "AIstudy",
  description: "Lifelong learning platform",
  applicationName: "AIstudy",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "AIstudy",
  },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [
      { url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ],
  },
};

export const viewport: Viewport = {
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: THEME_COLORS.light },
    { media: "(prefers-color-scheme: dark)", color: THEME_COLORS.dark },
  ],
};

const openingLocaleBootstrap = `(function(){try{var v=localStorage.getItem('aistudy.locale.v1');document.documentElement.lang=v==='en'?'en':'zh-CN';}catch(_){}})();`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: appearanceBootstrap }} />
        <script dangerouslySetInnerHTML={{ __html: openingLocaleBootstrap }} />
      </head>
      <body className="min-h-dvh bg-bg font-sans text-text antialiased selection:bg-selection"><AppearancePreferencesProvider><ToastProvider>{children}</ToastProvider></AppearancePreferencesProvider></body>
    </html>
  );
}
