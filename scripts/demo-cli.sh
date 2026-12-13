#!/usr/bin/env bash
# Scripted CAP-1 CLI walkthrough for recording the demo video. Runs fully offline against the
# Payments/Ledger example. Every command's exit code is part of the protocol contract.
set -u
cd "$(dirname "$0")/../examples/payments-ledger"
CAP="node ../../packages/cap-cli/dist/index.js"
step() { printf '\n\033[1;36m$ %s\033[0m\n' "$*"; sleep "${DEMO_PAUSE:-1}"; }

step cap diff openapi-v1.yaml openapi-v2.yaml
$CAP diff openapi-v1.yaml openapi-v2.yaml; echo "exit $? (1 = breaking changes detected)"

step cap gate releases/v2/compatibility.diff.cap.json --fail-on breaking
$CAP gate releases/v2/compatibility.diff.cap.json --fail-on breaking; echo "exit $?"

step cap inspect releases/v2/release.manifest.cap.json
$CAP inspect releases/v2/release.manifest.cap.json | head -n 20

step cap verify receipts/northwind-treasury.receipt.cap.json --bundle releases/v2/release.bundle.cap.json --consumer-keys keys/northwind-treasury.cap-keys.json
$CAP verify receipts/northwind-treasury.receipt.cap.json --bundle releases/v2/release.bundle.cap.json --consumer-keys keys/northwind-treasury.cap-keys.json; echo "exit $? (0 = VALID)"

TMP="$(mktemp -d)"
sed 's/"Northwind Treasury"/"Northwind Treasurz"/' receipts/northwind-treasury.receipt.cap.json > "$TMP/tampered.receipt.cap.json"
step "flip one byte, then: cap verify tampered.receipt.cap.json ..."
$CAP verify "$TMP/tampered.receipt.cap.json" --bundle releases/v2/release.bundle.cap.json --consumer-keys keys/northwind-treasury.cap-keys.json; echo "exit $? (3 = UNVERIFIED: SIGNATURE_INVALID)"
rm -rf "$TMP"
