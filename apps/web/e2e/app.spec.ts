import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, shot, test } from "./fixtures";

const TOKEN = "demo_cap1_payments_ledger_v2_7Qm4xR9tK2wZ8pL3nV6s";
const DEMO = resolve(process.cwd(), "../../examples/payments-ledger");

test.describe.serial("ContractProof web", () => {
  test("landing: live WebCrypto verification and 1-byte tamper", async ({ page, guard }) => {
    void guard;
    const res = await page.goto("/");
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Ship the API.");
    const status = page.getByTestId("verify-status");
    await expect(status).toHaveAttribute("data-status", "VERIFIED_REPLAY");
    await expect(page.getByTestId("verification-report")).toHaveAttribute("data-overall", "VALID");
    await expect(page.getByText("engine: webcrypto")).toBeVisible();
    await expect(page.getByTestId("install-command")).toContainText("npx @contractproof/cap init");
    await expect(page.getByTestId("pricing")).toContainText("$149");
    await expect(page.getByTestId("pricing")).toContainText("$299");
    await expect(page.getByTestId("pricing")).toContainText("$399");
    await expect(page.getByTestId("side-by-side-diff")).toContainText("idempotency_key");
    await shot(page, "landing");

    await page.getByTestId("tamper-button").click();
    await expect(status).toHaveAttribute("data-status", "SIGNATURE_INVALID");
    await expect(page.getByTestId("verification-report")).toHaveAttribute("data-overall", "INVALID");
    await expect(page.locator('[data-check="consumer_signature"]')).toHaveAttribute("data-check-status", "FAIL");
    await expect(page.getByTestId("tamper-note")).toBeVisible();

    await page.getByTestId("reset-button").click();
    await expect(status).toHaveAttribute("data-status", "VERIFIED_REPLAY");
  });

  test("inspect: client-side verification of pasted evidence, hashes, JCS, tamper", async ({ page, guard }) => {
    void guard;
    expect((await page.goto("/inspect"))?.status()).toBe(200);
    await page.getByTestId("load-demo").click();
    await page.getByTestId("inspect-verify").click();
    await expect(page.getByTestId("verify-status")).toHaveAttribute("data-status", "VERIFIED_REPLAY");
    await expect(page.getByTestId("hash-receipt")).toHaveText(/^[0-9a-f]{64}$/);
    await expect(page.getByTestId("hash-manifest")).toHaveText(/^1c90e754[0-9a-f]{56}$/);
    await expect(page.getByTestId("inspect-jcs")).toContainText('"schema_id":"cap.receipt.v1"');
    await shot(page, "inspect");

    const receipt = await page.getByTestId("receipt-input").inputValue();
    await page.getByTestId("receipt-input").fill(receipt.replace('"passed": 5', '"passed": 4').replace('"failed": 0', '"failed": 1').replace('"result": "accepted"', '"result": "rejected"'));
    await page.getByTestId("inspect-verify").click();
    await expect(page.getByTestId("verify-status")).toHaveAttribute("data-status", "SIGNATURE_INVALID");

    await page.getByTestId("receipt-input").fill('{"a":1,"a":2}');
    await page.getByTestId("inspect-verify").click();
    await expect(page.getByTestId("inspect-error")).toContainText(/duplicate/i);
  });

  test("dashboard: catalog, timeline, consumer matrix and gate from seeded evidence", async ({ page, guard }) => {
    void guard;
    expect((await page.goto("/dashboard"))?.status()).toBe(200);
    await expect(page.getByTestId("api-catalog")).toContainText("Payments Ledger API");
    await expect(page.getByTestId("release-timeline")).toContainText("v2.0.0");
    await expect(page.getByTestId("release-timeline")).toContainText("v1.0.0");
    const matrix = page.getByTestId("consumer-matrix");
    await expect(matrix.locator('tr[data-consumer="Northwind Treasury"]')).toHaveAttribute("data-status", "VERIFIED_REPLAY");
    await expect(matrix.locator('tr[data-consumer="Acme Checkout"]')).toHaveAttribute("data-status", "VERIFIED_REPLAY");
    await expect(matrix.locator('tr[data-consumer="Globex Payroll"]')).toHaveAttribute("data-status", "SELF_REPORTED");
    await expect(matrix.locator('tr[data-consumer="Initech Billing"]')).toHaveAttribute("data-status", "PENDING");
    await expect(matrix.locator('tr[data-consumer="Umbrella Marketplace"]')).toHaveAttribute("data-status", "REJECTED");
    await expect(page.getByTestId("gate-state")).toHaveAttribute("data-state", "BLOCKED");
    await expect(page.getByTestId("provider-signature")).toContainText("PROVIDER SIGNATURES VALID");
    await expect(page.getByTestId("share-url")).toHaveText("http://localhost:3101/verify/" + TOKEN);
    await shot(page, "dashboard");
  });

  test("portal: zero-login upload of a real signed receipt updates the dashboard", async ({ page, guard }) => {
    void guard;
    const res = await page.goto("/verify/" + TOKEN);
    expect(res?.status()).toBe(200);
    expect(res?.headers()["cache-control"]).toContain("no-store");
    expect(res?.headers()["referrer-policy"]).toBe("no-referrer");
    await expect(page.getByTestId("provider-verified")).toContainText("PROVIDER VERIFIED");
    await expect(page.getByTestId("attest-command")).toContainText("--mode verified_replay");
    await page.getByTestId("portal-file").setInputFiles({ name: "initech-billing.receipt.cap.json", mimeType: "application/json", buffer: readFileSync(resolve(DEMO, "receipts/initech-billing.receipt.cap.json")) });
    await expect(page.getByTestId("portal-success")).toContainText("recorded");
    await expect(page.getByTestId("portal-success").getByText("VERIFIED_REPLAY")).toBeVisible();
    await page.getByTestId("portal-success").scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollBy(0, 120));
    await shot(page, "portal");

    await page.goto("/dashboard");
    const row = page.getByTestId("consumer-matrix").locator('tr[data-consumer="Initech Billing"]');
    await expect(row).toHaveAttribute("data-status", "VERIFIED_REPLAY");
    await expect(page.getByTestId("metric-accepted-consumer-orgs")).toHaveText("4");
  });

  test("portal: tampered receipt fails server signature verification (422) and is never stored", async ({ page, guard }) => {
    guard.allow(/\/receipts$|status of 422/);
    await page.goto("/verify/" + TOKEN);
    const r = JSON.parse(readFileSync(resolve(DEMO, "receipts/initech-billing.receipt.cap.json"), "utf8"));
    r.consumer_test_summary.passed = r.consumer_test_summary.passed - 1;
    r.consumer_test_summary.failed = r.consumer_test_summary.failed + 1;
    r.consumer_test_summary.result = "rejected";
    await page.getByTestId("portal-file").setInputFiles({ name: "tampered.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(r)) });
    await expect(page.getByTestId("portal-error")).toContainText("INVALID_RECEIPT_SIGNATURE");
    const stored = await page.request.get("/api/releases/c3e6a9b2-4d7f-4a0c-9e3b-5f8d1a4c7e02/receipts");
    const ids = ((await stored.json()) as { data: { receipt_sha256: string; consumer_org_id: string }[] }).data.filter((x) => x.consumer_org_id === r.consumer_org_identity.org_id);
    expect(ids).toHaveLength(1);
  });

  test("portal: expired receipt is rejected before submission", async ({ page, guard }) => {
    void guard;
    await page.goto("/verify/" + TOKEN);
    await page.getByTestId("portal-file").setInputFiles({ name: "expired.json", mimeType: "application/json", buffer: readFileSync(resolve(DEMO, "receipts/expired.receipt.cap.json")) });
    await expect(page.getByTestId("portal-error")).toContainText(/expired/i);
  });

  test("portal: unknown token renders a uniform invalid-link page", async ({ page, guard }) => {
    void guard;
    expect((await page.goto("/verify/" + "x".repeat(43)))?.status()).toBe(200);
    await expect(page.getByTestId("portal-invalid")).toBeVisible();
  });

  test("settings: keys, show-once API token and Paddle billing state", async ({ page, guard }) => {
    void guard;
    expect((await page.goto("/settings"))?.status()).toBe(200);
    await expect(page.getByTestId("signing-keys")).toContainText("ledgerly-cap-2026-001");
    await expect(page.getByTestId("audit-log")).toContainText("receipt.recorded");
    await shot(page, "settings");
    await page.getByTestId("token-name").fill("E2E publisher");
    await page.getByTestId("token-create").click();
    await expect(page.getByTestId("token-secret")).toContainText(/cap_live_[A-Za-z0-9_-]{32}/);
    await expect(page.getByTestId("upgrade-team")).toBeDisabled();
    await expect(page.getByTestId("billing-status")).toContainText("Billing not configured on this server");
    const checkout = await page.request.post("/api/billing/checkout", { data: { plan: "team" }, headers: { Origin: "http://localhost:3101" } });
    expect(checkout.status()).toBe(503);
    expect((await checkout.json()).error.code).toBe("BILLING_NOT_CONFIGURED");
  });

  test("well-known key document and health", async ({ request }) => {
    const keys = await request.get("/.well-known/cap-keys.json");
    expect(keys.status()).toBe(200);
    expect((await keys.json()).schema_id).toBe("cap.keys.v1");
    expect((await (await request.get("/api/health")).json()).status).toBe("ok");
  });
});
