import Link from "next/link";
import { Logo } from "./brand";

const NAV = [
  { href: "/dashboard", label: "Releases", icon: "M4 6h16M4 12h16M4 18h10" },
  { href: "/inspect", label: "Inspector", icon: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm9 16-4.35-4.35" },
  { href: "/settings", label: "Settings", icon: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7.4-3a7.4 7.4 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7.3 7.3 0 0 0-2-1.2L14.5 3h-5l-.4 2.6a7.3 7.3 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7.3 7.3 0 0 0 2 1.2l.4 2.6h5l.4-2.6a7.3 7.3 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2Z" }
];

export function AppShell({ active, orgName, plan, children }: { active: string; orgName: string; plan: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen bg-paper">
      <aside className="sticky top-0 flex h-screen w-[240px] shrink-0 flex-col bg-midnight px-4 py-5 text-white">
        <div className="px-2"><Logo /></div>
        <div className="mt-7 rounded-[12px] border border-white/[0.07] bg-panel px-3 py-2.5">
          <p className="text-[11px] uppercase tracking-wider text-white/40">Organisation</p>
          <p className="mt-0.5 truncate text-[14px] font-semibold">{orgName}</p>
          <span className="mt-1.5 inline-block rounded-md bg-proof/12 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-proof">{plan}</span>
        </div>
        <nav className="mt-6 space-y-1">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className={"flex items-center gap-3 rounded-[10px] px-3 py-2 text-[14px] transition " + (active === n.href ? "bg-white/[0.08] font-medium text-white" : "text-white/60 hover:bg-white/[0.04] hover:text-white")}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={n.icon} /></svg>
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="mt-auto rounded-[12px] border border-white/[0.07] p-3 text-[12px] leading-relaxed text-white/45">
          Local-first mode · SQLite
          <br />
          <a className="text-link hover:underline" href="/.well-known/cap-keys.json">/.well-known/cap-keys.json</a>
        </div>
      </aside>
      <main className="min-w-0 flex-1">{children}</main>
    </div>
  );
}

export function PageHeader({ eyebrow, title, children }: { eyebrow: string; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line bg-surface px-10 py-6">
      <div>
        <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted">{eyebrow}</p>
        <h1 className="mt-1.5 text-[28px] font-bold tracking-tight text-ink">{title}</h1>
      </div>
      {children}
    </div>
  );
}

export function Card({ title, action, children, className = "", id }: { title?: string; action?: React.ReactNode; children: React.ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={"rounded-[16px] border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,39,0.04)] " + className}>
      {title && (
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <h2 className="text-[14.5px] font-semibold text-ink">{title}</h2>
          {action}
        </div>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

export function NotConfigured() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-paper px-6">
      <div className="max-w-md rounded-[16px] border border-line bg-surface p-8 text-center">
        <p className="text-[18px] font-semibold">Authentication is not configured</p>
        <p className="mt-2 text-[14px] text-muted">This deployment runs with CONTRACTPROOF_AUTH_MODE=disabled. Set it to local for a local-first install, or configure an identity provider.</p>
      </div>
    </div>
  );
}
