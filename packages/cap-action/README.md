# ContractProof CAP-1 GitHub Action

Runs the deterministic OpenAPI diff, enforces a release policy, verifies signed consumer acceptance receipts offline and upserts a single PR comment.

```yaml
- uses: zelfinberg-cloud/contractproof/packages/cap-action@v0.1.0
  with:
    old-spec: openapi-v1.yaml
    new-spec: openapi-v2.yaml
    fail-on: breaking,indeterminate
    bundle: releases/v2/release.bundle.cap.json
    receipts: receipts/*.receipt.cap.json
    consumer-keys: keys/consumers/*.cap-keys.json
    breaking-requires-acceptance: true
    min-acceptances: 2
```

Apache-2.0
