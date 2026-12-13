import Link from "next/link";

export function Logo({ dark = true }: { dark?: boolean }) {
  return (
    <Link href="/" className="flex items-center gap-2.5" aria-label="ContractProof home">
      <svg width="28" height="28" viewBox="0 0 64 64" aria-hidden="true">
        <rect width="64" height="64" rx="14" fill={dark ? "#202F45" : "#101827"} />
        <path d="M41 22.5a13 13 0 1 0 0 19" fill="none" stroke="#70DDB5" strokeWidth="6" strokeLinecap="round" />
        <circle cx="44.5" cy="32" r="3.5" fill="#5C8EFF" />
      </svg>
      <span className={"text-[15px] font-semibold tracking-tight " + (dark ? "text-white" : "text-ink")}>ContractProof</span>
    </Link>
  );
}

export function SiteNav() {
  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.06] bg-midnight/85 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-[1280px] items-center justify-between px-6">
        <Logo />
        <nav className="flex items-center gap-7 text-[14px] text-white/70">
          <Link className="hover:text-white" href="/#protocol">Protocol</Link>
          <Link className="hover:text-white" href="/inspect">Inspector</Link>
          <Link className="hover:text-white" href="/#pricing">Pricing</Link>
          <Link className="hover:text-white" href="/#docs">Docs</Link>
          <Link className="rounded-[10px] bg-white px-3.5 py-2 font-medium text-midnight hover:bg-white/90" href="/dashboard">Open dashboard</Link>
        </nav>
      </div>
    </header>
  );
}
