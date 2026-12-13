/** Renders a signed CAP-1 artifact envelope as syntax-highlighted JSON with hash/signature fields emphasised. */
export function EnvelopeViewer({ value, emphasize = ["signature", "signer_key_id", "provider_manifest_sha256", "diff_sha256", "new_spec_sha256", "old_spec_sha256", "document_sha256"], maxHeight = 360 }: { value: unknown; emphasize?: string[]; maxHeight?: number }) {
  const text = JSON.stringify(value, null, 2);
  const lines = text.split("\n");
  return (
    <pre className="scroll-thin overflow-auto rounded-[12px] border border-white/[0.07] bg-[#0b1220] p-4 font-mono text-[11.5px] leading-[19px] text-white/70" style={{ maxHeight }} data-testid="envelope">
      {lines.map((line, i) => {
        const m = /^(\s*)"([^"]+)":\s?(.*)$/.exec(line);
        if (!m) return <div key={i}>{line}</div>;
        const [, indent, key, rest] = m;
        const hot = emphasize.includes(key!);
        return (
          <div key={i} className={hot ? "-mx-4 bg-link/[0.08] px-4" : ""}>
            {indent}
            <span className={hot ? "text-link" : "text-[#9fb4d6]"}>&quot;{key}&quot;</span>
            {": "}
            <span className={/^"/.test(rest!) ? "text-proof/90" : /^(true|false|null)/.test(rest!) ? "text-warning" : /^-?\d/.test(rest!) ? "text-[#f2a7d6]" : ""}>{rest}</span>
          </div>
        );
      })}
    </pre>
  );
}
