import { MarketingFooter, MarketingHeader } from "@/components/marketing/MarketingShell";

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return (
    <div id="top" className="norvik-shell flex min-h-screen flex-col transition-colors duration-300" data-nv-theme="dark">
      <MarketingHeader />
      <main className="flex-1">{children}</main>
      <MarketingFooter />
    </div>
  );
}
