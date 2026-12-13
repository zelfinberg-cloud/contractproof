# @contractproof/cap

The ContractProof CAP-1 command-line tool. Offline OpenAPI 3.0/3.1 compatibility diffs, Ed25519-signed release manifests, consumer acceptance receipts and verification.

```bash
npx @contractproof/cap init
npx @contractproof/cap diff openapi-v1.yaml openapi-v2.yaml
npx @contractproof/cap release --spec openapi-v2.yaml --previous openapi-v1.yaml --out releases/v2
npx @contractproof/cap attest --bundle release.bundle.cap.json --mode verified_replay --suite consumer.suite.json --key consumer.key
npx @contractproof/cap verify acceptance.receipt.cap.json --bundle release.bundle.cap.json --consumer-keys consumer.cap-keys.json
```

Exit codes: 0 pass · 1 policy failure · 2 invalid input · 3 unverified. `CAP_NOW` pins the clock for reproducible output; `CAP_KEY_PASSPHRASE` encrypts private key files (scrypt + AES-256-GCM).

Apache-2.0
