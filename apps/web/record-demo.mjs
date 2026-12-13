
import { chromium } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
const base = "http://localhost:3100";
const dir = "/workspace/contractproof/artifacts/.rec";
const receipt = readFileSync("/workspace/contractproof/examples/payments-ledger/receipts/initech-billing.receipt.cap.json", "utf8");
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, recordVideo: { dir, size: { width: 1280, height: 720 } } });
const page = await ctx.newPage();
const t0 = Date.now();
const wait = (ms) => page.waitForTimeout(ms);
const smoothScrollTo = async (sel) => {
  await page.evaluate(async (s) => {
    const el = document.querySelector(s); const r = el.getBoundingClientRect();
    const target = window.scrollY + r.top - 90; const start = window.scrollY; const dur = 1200; const t = performance.now();
    await new Promise((res) => { const step = (n) => { const p = Math.min(1, (n - t) / dur); const e = p < .5 ? 2*p*p : 1 - Math.pow(-2*p+2,2)/2; window.scrollTo(0, start + (target - start) * e); p < 1 ? requestAnimationFrame(step) : res(); }; requestAnimationFrame(step); });
  }, sel);
};
const log = {};
await page.goto(base + "/", { waitUntil: "networkidle" });
await wait(400); log.contentStart = (Date.now() - t0) / 1000;
// Scene 1
await wait(4000);
await smoothScrollTo('[data-testid="live-verifier"]'); await wait(900);
await page.getByTestId("tamper-button").click(); await wait(3200);
log.tamperStatus = await page.locator('[data-testid="live-verifier"]').innerText().then(t => /SIGNATURE_INVALID/.test(t));
await page.getByTestId("reset-button").click(); await wait(2800);
log.restoreStatus = await page.locator('[data-testid="live-verifier"]').innerText().then(t => /VERIFIED_REPLAY/.test(t));
// Scene 2
await page.goto(base + "/dashboard", { waitUntil: "networkidle" }); await wait(4000);
log.gate = await page.getByTestId("gate-state").getAttribute("data-state");
log.matrixBefore = await page.getByTestId("consumer-matrix").innerText();
// Scene 3
await page.goto(base + "/verify/demo_cap1_payments_ledger_v2_7Qm4xR9tK2wZ8pL3nV6s", { waitUntil: "networkidle" }); await wait(3200);
await page.mouse.wheel(0, 500); await wait(700);
await page.locator("details summary").first().click(); await wait(300);
await page.getByTestId("portal-paste").fill(receipt); await wait(500);
await page.locator('[data-testid="portal-upload"]').scrollIntoViewIfNeeded();
await page.getByTestId("portal-submit").click();
await page.getByTestId("portal-success").waitFor({ timeout: 10000 });
await page.getByTestId("portal-success").scrollIntoViewIfNeeded(); await wait(3800);
log.success = await page.getByTestId("portal-success").innerText();
// Scene 4
await page.goto(base + "/dashboard", { waitUntil: "networkidle" }); await wait(4200);
log.matrixAfter = await page.getByTestId("consumer-matrix").innerText();
// Scene 5
await page.goto(base + "/inspect", { waitUntil: "networkidle" }); await wait(500);
await page.getByTestId("load-demo").click(); await wait(500);
await page.getByTestId("inspect-verify").click(); await wait(4000);
log.inspect = await page.locator("body").innerText().then(t => t.slice(0, 600));
log.total = (Date.now() - t0) / 1000;
const vid = page.video();
await ctx.close(); await browser.close();
log.video = await vid.path();
writeFileSync(dir + "/log.json", JSON.stringify(log, null, 1));
console.log(JSON.stringify(log, null, 1));
