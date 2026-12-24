import type { Metadata } from "next";
import { Urbanist } from "next/font/google";
import "./globals.css";

const urbanist = Urbanist({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-urbanist",
  display: "swap",
});

export const metadata: Metadata = {
  title: "RUHVION CRM — Multi-Company Business Management SaaS",
  description:
    "Unified cloud CRM, sales pipeline, project operations, finance, procurement, inventory, workforce and analytics platform for modern companies.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={urbanist.variable} suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(() => { try { const t = localStorage.getItem('ruvian:theme'); if (t === 'dark') document.documentElement.classList.add('dark'); } catch {} })();`,
          }}
        />
      </head>
      <body className="font-sans">{children}</body>
    </html>
  );
}
