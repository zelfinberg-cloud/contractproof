# @contractproof/cap-spec

Reference implementation of the CAP-1 protocol: JSON Schemas (`cap.release.v1`, `cap.diff.v1`, `cap.receipt.v1`, `cap.keys.v1`) compiled to CSP-safe standalone validators, RFC 8785 canonicalization with a strict JSON parser, SHA-256 content hashes, domain-separated Ed25519 signatures (WebCrypto with an audited noble fallback), the deterministic OpenAPI compatibility engine and the offline verifier (`verifyBundle`). Runs in Node.js and browsers.

Apache-2.0
