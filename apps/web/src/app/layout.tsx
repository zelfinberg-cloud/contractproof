import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "ContractProof — Ship the API. Prove it was accepted.", template: "%s · ContractProof" },
  description: "CAP-1: portable, cryptographically verifiable API acceptance between independent organisations. Ed25519-signed release manifests, compatibility diffs and consumer acceptance receipts.",
  icons: { icon: "/icon.svg" }
};

export const viewport: Viewport = { themeColor: "#101827", width: "device-width", initialScale: 1 };

/** Every page is rendered per request so the proxy's CSP nonce reaches Next.js scripts. */
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  await headers();
  return (
    <html lang="en">
      <body className="min-h-screen bg-paper font-sans text-ink">{children}</body>
    </html>
  );
}
