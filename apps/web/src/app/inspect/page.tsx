import type { Metadata } from "next";
import { SiteNav } from "@/components/brand";
import { Inspector } from "@/components/inspector";
import { loadDemoEvidence } from "@/server/demo";

export const metadata: Metadata = { title: "CAP-1 Receipt Inspector" };

export default async function InspectPage() {
  const { evidence } = await loadDemoEvidence();
  return (
    <div className="min-h-screen bg-midnight text-white">
      <SiteNav />
      <div className="mx-auto max-w-[1280px] px-6 pb-20 pt-12">
        <p className="font-mono text-[12px] tracking-[0.16em] text-proof">OFFLINE · BROWSER-SIDE · NO UPLOAD</p>
        <h1 className="mt-3 text-[40px] font-bold tracking-tight">CAP-1 Receipt Inspector</h1>
        <p className="mt-2 max-w-[640px] text-[16px] text-white/55">Verify signed API acceptance evidence locally in your browser: strict JSON parsing, schema, RFC 8785 canonicalization, SHA-256 bindings and Ed25519 signatures.</p>
        <div className="mt-10">
          <Inspector demo={evidence} />
        </div>
      </div>
    </div>
  );
}
