import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans_Hebrew } from "next/font/google";
import { UpgradeProvider } from "@/components/UpgradeSheet";
import "./globals.css";

// Plex has the plain, slightly mechanical look of a label or a till slip, which
// is what this app is about; its mono is for the digits of a barcode. Both are
// served from our own origin (next/font), so the CSP stays as it is.
const sans = IBM_Plex_Sans_Hebrew({ subsets: ["hebrew", "latin"], weight: ["400", "500", "600", "700"], variable: "--font-plex", display: "swap" });
const mono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-plex-mono", display: "swap" });

export const metadata: Metadata = {
  title: "scan home",
  description: "רשימת קניות שמתמלאת מסורק ברקודים בבית",
  applicationName: "scan home",
  // iOS ignores the web manifest for these: without them "Add to Home Screen"
  // opens in a browser tab with Safari's bars instead of full screen.
  appleWebApp: { capable: true, title: "scan home", statusBarStyle: "default" },
  icons: {
    icon: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
  },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Lets the layout reach under the notch and home bar; padding with
  // env(safe-area-inset-*) keeps controls out from under them.
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0a0a" },
  ],
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="he" dir="rtl" className={`${sans.variable} ${mono.variable}`}>
      <body className="antialiased">
        <UpgradeProvider>{children}</UpgradeProvider>
      </body>
    </html>
  );
}
