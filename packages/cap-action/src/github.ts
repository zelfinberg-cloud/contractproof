import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { COMMENT_MARKER } from "./pr-comment.js";

export function getInput(name: string, fallback = ""): string {
  const v = process.env["INPUT_" + name.replace(/ /g, "_").toUpperCase()];
  return v === undefined || v.trim() === "" ? fallback : v.trim();
}

export function setOutput(name: string, value: string): void {
  const file = process.env.GITHUB_OUTPUT;
  if (file) appendFileSync(file, name + "=" + value.replace(/[\r\n]/g, " ") + "\n");
}

export function writeSummary(markdown: string): void {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) appendFileSync(file, markdown);
}

export function pullRequestNumber(): number | null {
  const path = process.env.GITHUB_EVENT_PATH;
  if (!path || !existsSync(path)) return null;
  try {
    const event = JSON.parse(readFileSync(path, "utf8")) as { pull_request?: { number?: number } };
    return typeof event.pull_request?.number === "number" ? event.pull_request.number : null;
  } catch {
    return null;
  }
}

/** Creates or updates the single CAP-1 comment on the pull request (identified by a hidden marker). */
export async function upsertComment(token: string, body: string, fetchImpl: typeof fetch = fetch): Promise<"created" | "updated"> {
  const repo = process.env.GITHUB_REPOSITORY;
  const pr = pullRequestNumber();
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo) || pr === null) throw new Error("Not running on a pull_request event.");
  const api = (process.env.GITHUB_API_URL ?? "https://api.github.com").replace(/\/$/, "");
  const headers = { Authorization: "Bearer " + token, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json" };
  const list = await fetchImpl(api + "/repos/" + repo + "/issues/" + pr + "/comments?per_page=100", { headers });
  if (!list.ok) throw new Error("Listing comments failed: HTTP " + list.status);
  const comments = (await list.json()) as Array<{ id: number; body?: string }>;
  const existing = comments.find((c) => c.body?.startsWith(COMMENT_MARKER));
  const res = existing
    ? await fetchImpl(api + "/repos/" + repo + "/issues/comments/" + existing.id, { method: "PATCH", headers, body: JSON.stringify({ body }) })
    : await fetchImpl(api + "/repos/" + repo + "/issues/" + pr + "/comments", { method: "POST", headers, body: JSON.stringify({ body }) });
  if (!res.ok) throw new Error("Writing the comment failed: HTTP " + res.status);
  return existing ? "updated" : "created";
}
