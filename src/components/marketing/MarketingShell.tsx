"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Moon, Sun } from "lucide-react";

export function RuvianLogo({ size = "md" }: { dark?: boolean; size?: "md" | "lg" }) {
  const hClass = size === "lg" ? "h-32" : "h-14";
  return (
    <Link href="/" className="inline-flex items-center">
      <img
        src="/ruhvion-logo-light.png"
        alt="Ruhvion CRM"
        className={`${hClass} w-auto object-contain dark:hidden`}
      />
      <img
        src="/ruhvion-logo-dark.png"
        alt="Ruhvion CRM"
        className={`hidden ${hClass} w-auto object-contain dark:block`}
      />
    </Link>
  );
}

export function MarketingHeader() {
  const [nvTheme, setNvTheme] = useState<"dark" | "light">("dark");

  useEffect(() => {
    try {
      const saved = localStorage.getItem("ruvian:theme");
      const active: "dark" | "light" = saved === "light" ? "light" : "dark";
      setNvTheme(active);
      document.documentElement.classList.toggle("dark", active === "dark");
      document.querySelector(".norvik-shell")?.setAttribute("data-nv-theme", active);
    } catch {
      // ignore storage errors
    }
  }, []);

  function toggleTheme() {
    const next: "dark" | "light" = nvTheme === "dark" ? "light" : "dark";
    setNvTheme(next);
    document.documentElement.classList.toggle("dark", next === "dark");
    document.querySelector(".norvik-shell")?.setAttribute("data-nv-theme", next);
    try {
      localStorage.setItem("ruvian:theme", next);
    } catch {
      // ignore
    }
  }

  const nav = [
    { href: "/features", label: "Features" },
    { href: "/solutions", label: "Solutions" },
    { href: "/pricing", label: "Pricing" },
    { href: "/about", label: "About" },
    { href: "/contact", label: "Contact" },
  ];

  return (
    <header
      className="sticky top-0 z-40 h-[76px] backdrop-blur-md transition-colors"
      style={{
        background: "var(--nv-hdr)",
        borderBottom: "1px solid var(--nv-line)",
      }}
    >
      <div className="mx-auto flex h-full max-w-[1840px] items-center justify-between px-5 sm:px-8 lg:px-12">
        <RuvianLogo dark={nvTheme === "dark"} />

        <div className="flex items-center gap-5 lg:gap-7">
          <nav className="hidden items-center gap-6 md:flex">
            {nav.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="text-sm font-medium transition hover:text-[var(--nv-acc)]"
                style={{ color: "var(--nv-muted)" }}
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle color theme"
            className="flex h-11 w-11 items-center justify-center rounded-full border transition hover:border-[var(--nv-acc)]"
            style={{
              borderColor: "var(--nv-line-2)",
              color: "var(--nv-ink)",
            }}
          >
            {nvTheme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          <Link
            href="/signin"
            className="hidden text-sm font-semibold transition hover:text-[var(--nv-acc)] sm:inline-block"
            style={{ color: "var(--nv-ink)" }}
          >
            Sign In
          </Link>

          <Link
            href="/signup"
            className="inline-flex h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold transition hover:opacity-90"
            style={{ background: "var(--nv-acc)", color: "var(--nv-acc-ink)" }}
          >
            Create Workspace
            <ArrowUpRight className="h-4 w-4" />
          </Link>
        </div>
      </div>
    </header>
  );
}

export function MarketingFooter() {
  return (
    <footer
      className="pt-14"
      style={{
        background: "var(--nv-bg-2)",
        borderTop: "1px solid var(--nv-line)",
        color: "var(--nv-muted)",
      }}
    >
      <div className="mx-auto grid max-w-[1840px] gap-10 px-5 pb-12 sm:px-8 md:grid-cols-[2fr_1fr_1fr_1.3fr] lg:px-12">
        <div className="space-y-4">
          <RuvianLogo dark />
          <p className="max-w-sm text-sm leading-relaxed" style={{ color: "var(--nv-muted)" }}>
            A multi-tenant business operating system built like a system — uniting CRM, site inspections,
            estimations, projects, procurement, finance, and workforce in one dedicated workspace.
          </p>
        </div>

        <div>
          <h4 className="nv-mono mb-3 text-xs uppercase tracking-wider" style={{ color: "var(--nv-dim)" }}>
            [ platform ]
          </h4>
          <ul className="space-y-2.5 text-sm">
            <li><Link href="/features" className="transition hover:text-[var(--nv-acc)]">Features</Link></li>
            <li><Link href="/solutions" className="transition hover:text-[var(--nv-acc)]">Solutions</Link></li>
            <li><Link href="/pricing" className="transition hover:text-[var(--nv-acc)]">Pricing</Link></li>
            <li><Link href="/about" className="transition hover:text-[var(--nv-acc)]">About</Link></li>
            <li><Link href="/contact" className="transition hover:text-[var(--nv-acc)]">Contact</Link></li>
          </ul>
        </div>

        <div>
          <h4 className="nv-mono mb-3 text-xs uppercase tracking-wider" style={{ color: "var(--nv-dim)" }}>
            [ workspace ]
          </h4>
          <ul className="space-y-2.5 text-sm">
            <li><Link href="/signin" className="transition hover:text-[var(--nv-acc)]">Sign In</Link></li>
            <li><Link href="/signup" className="transition hover:text-[var(--nv-acc)]">Create Company</Link></li>
          </ul>
        </div>

        <div>
          <h4 className="nv-mono mb-3 text-xs uppercase tracking-wider" style={{ color: "var(--nv-dim)" }}>
            [ solutions ]
          </h4>
          <ul className="space-y-2.5 text-sm">
            <li><Link href="/solutions" className="transition hover:text-[var(--nv-acc)]">Sales &amp; Estimations</Link></li>
            <li><Link href="/solutions" className="transition hover:text-[var(--nv-acc)]">Projects &amp; Finance</Link></li>
            <li><Link href="/solutions" className="transition hover:text-[var(--nv-acc)]">Procurement &amp; Workforce</Link></li>
          </ul>
        </div>
      </div>

      {/* Giant Editorial Wordmark — only CRM highlighted */}
      <div className="mx-auto max-w-[1840px] overflow-hidden px-5 sm:px-8 lg:px-12">
        <div
          className="nv-mark select-none text-center font-bold uppercase leading-[0.86] tracking-[0.04em]"
          style={{
            fontSize: "clamp(2.8rem, 11.5vw, 11.5rem)",
            color: "var(--nv-ink)",
            opacity: 0.92,
          }}
        >
          RUHVION <span style={{ color: "var(--nv-acc)" }}>CRM</span>
        </div>
      </div>

      <div
        className="mx-auto mt-6 flex max-w-[1840px] flex-wrap items-center justify-between gap-4 px-5 py-5 text-xs sm:px-8 lg:px-12"
        style={{ borderTop: "1px solid var(--nv-line)", color: "var(--nv-dim)" }}
      >
        <span>© {new Date().getFullYear()} RUHVION CRM. Multi-Tenant Business Operating System.</span>
        <a href="#top" className="nv-mono transition hover:text-[var(--nv-acc)]">
          Back to top ↑
        </a>
      </div>
    </footer>
  );
}
