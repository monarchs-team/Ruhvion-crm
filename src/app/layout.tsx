import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "RUHVION CRM — Multi-Company Business Management SaaS",
  description:
    "Unified cloud CRM, sales pipeline, project operations, finance, procurement, inventory, workforce and analytics platform for modern companies.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600&family=JetBrains+Mono:wght@400;500&family=Outfit:wght@600;700&family=Syne:wght@600;700&family=Urbanist:wght@400;500;600;700;800&display=swap"
        />
        <script
          dangerouslySetInnerHTML={{
            __html: `(() => { try { const t = localStorage.getItem('ruvian:theme') || 'dark'; document.documentElement.classList.toggle('dark', t === 'dark'); } catch {} })();`,
          }}
        />
      </head>
      <body className="font-sans">{children}</body>
    </html>
  );
}
