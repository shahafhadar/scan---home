import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "scan home · רשימת קניות שמתמלאת לבד",
  description: "סורק ברקוד קטן במטבח, ורשימת קניות שמתעדכנת בזמן אמת אצל כל מי שבבית. בקרוב.",
  // Not yet a product anyone can use: not worth finding in a search. Drop this
  // line when the owner decides to launch.
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f5f6f3" },
    { media: "(prefers-color-scheme: dark)", color: "#0e100e" },
  ],
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="he" dir="rtl" className="scroll-smooth">
      <body className="antialiased">{children}</body>
    </html>
  );
}
