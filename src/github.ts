/**
 * Publishing to the community catalog from the device, signed in to GitHub.
 *
 * Sign-in uses GitHub's device flow: the plugin shows a short code, the user
 * enters it at github.com/login/device on any device, and the plugin gets a
 * user token for the catalog's GitHub App. That app only has "Issues: read
 * and write" on the catalog repository, so the token cannot touch anything
 * else. Requests go through Decky's fetchNoCors (the loader's certificates).
 *
 * A submission is an issue in the same format as the web form, which the
 * Catalog workflow reviews and publishes.
 */
import { fetchNoCors } from "@decky/api";
import { CATALOG_REPO } from "./catalog";

/**
 * Client ID of the catalog's GitHub App (public, not a secret). With it empty
 * the plugin only offers the browser form.
 */
export const GITHUB_APP_CLIENT_ID = "Iv23liW4DbtfJ9OJfhbM";
export const githubConfigured = () => Boolean(GITHUB_APP_CLIENT_ID);

const TIMEOUT_MS = 15000;
const API = "https://api.github.com";
const JSON_HEADERS = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };

async function request(url: string, init: { method: string; headers?: Record<string, string>; body?: string }) {
  const response = await Promise.race([
    fetchNoCors(url, init),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), TIMEOUT_MS)),
  ]);
  let json: any = null;
  try {
    json = JSON.parse(await response.text());
  } catch {
    json = null;
  }
  return { status: response.status, json };
}

const form = (values: Record<string, string>) => new URLSearchParams(values).toString();

export interface DeviceCode {
  deviceCode: string;
  userCode: string;
  uri: string;
  /** Seconds between polls, as GitHub asks. */
  interval: number;
  expiresAt: number;
}

export async function startDeviceFlow(): Promise<DeviceCode> {
  const { status, json } = await request("https://github.com/login/device/code", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
    body: form({ client_id: GITHUB_APP_CLIENT_ID }),
  });
  if (status !== 200 || !json?.device_code || !json?.user_code) {
    throw new Error(json?.error_description || json?.error || `HTTP ${status}`);
  }
  return {
    deviceCode: String(json.device_code),
    userCode: String(json.user_code),
    uri: String(json.verification_uri || "https://github.com/login/device"),
    interval: Math.max(5, Number(json.interval) || 5),
    expiresAt: Date.now() + (Number(json.expires_in) || 900) * 1000,
  };
}

/** A user token and, when the app makes tokens expire, how to renew it. */
export interface TokenBundle {
  token: string;
  refreshToken: string | null;
  /** Milliseconds since the epoch; null when the token does not expire. */
  expiresAt: number | null;
  refreshExpiresAt: number | null;
}

function bundle(json: any): TokenBundle {
  const now = Date.now();
  return {
    token: String(json.access_token),
    refreshToken: typeof json.refresh_token === "string" ? json.refresh_token : null,
    expiresAt: Number(json.expires_in) > 0 ? now + Number(json.expires_in) * 1000 : null,
    refreshExpiresAt: Number(json.refresh_token_expires_in) > 0 ? now + Number(json.refresh_token_expires_in) * 1000 : null,
  };
}

export type PollResult =
  | { status: "ok"; tokens: TokenBundle }
  | { status: "pending" }
  | { status: "slow_down" }
  | { status: "failed"; error: string };

export async function pollDeviceFlow(deviceCode: string): Promise<PollResult> {
  const { json } = await request("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
    body: form({
      client_id: GITHUB_APP_CLIENT_ID,
      device_code: deviceCode,
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    }),
  });
  if (json?.access_token) return { status: "ok", tokens: bundle(json) };
  if (json?.error === "authorization_pending") return { status: "pending" };
  if (json?.error === "slow_down") return { status: "slow_down" };
  if (json?.error === "access_denied") return { status: "failed", error: "Sign-in was cancelled on GitHub." };
  if (json?.error === "expired_token") return { status: "failed", error: "The code expired. Try again." };
  return { status: "failed", error: json?.error_description || json?.error || "GitHub did not answer." };
}

/** A new token from the refresh token (GitHub Apps with expiring tokens); null if refused. */
export async function refreshTokens(refreshToken: string): Promise<TokenBundle | null> {
  const { json } = await request("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
    body: form({ client_id: GITHUB_APP_CLIENT_ID, grant_type: "refresh_token", refresh_token: refreshToken }),
  });
  return json?.access_token ? bundle(json) : null;
}

const auth = (token: string) => ({ ...JSON_HEADERS, Authorization: `Bearer ${token}` });

/** The signed-in user's login, or null when the token no longer works. */
export async function getLogin(token: string): Promise<string | null> {
  const { status, json } = await request(`${API}/user`, { method: "GET", headers: auth(token) });
  return status === 200 && typeof json?.login === "string" ? json.login : null;
}

/** The issue body, in the same format as the web form (.github/ISSUE_TEMPLATE/profile.yml). */
export function submissionBody(code: string, details: string) {
  return `### Profile code\n\n\`\`\`text\n${code}\n\`\`\`\n\n### Details\n\n${details.trim() || "_No response_"}\n`;
}

export type SubmitResult =
  | { ok: true; number: number; url: string }
  | { ok: false; error: string; signedOut?: boolean };

export async function createSubmission(token: string, title: string, body: string): Promise<SubmitResult> {
  const { status, json } = await request(`${API}/repos/${CATALOG_REPO}/issues`, {
    method: "POST",
    headers: { ...auth(token), "Content-Type": "application/json" },
    body: JSON.stringify({ title, body }),
  });
  if (status === 201 && typeof json?.number === "number") {
    return { ok: true, number: json.number, url: String(json.html_url || "") };
  }
  if (status === 401) return { ok: false, error: "The GitHub sign-in expired: connect again.", signedOut: true };
  if (status === 403 || status === 404) {
    return { ok: false, error: "GitHub refused the submission: the app may not be installed on the catalog." };
  }
  return { ok: false, error: json?.message || `HTTP ${status}` };
}

export type Vote = "+1" | "-1";

export interface VoteState {
  up: number;
  down: number;
  /** The signed-in user's reaction (and its id, to take it back), if any. */
  mine: { vote: Vote; id: number } | null;
}

/** 👍 / 👎 counts of a submission and the vote `login` gave, if any. */
export async function getVotes(token: string | null, issue: number, login: string | null): Promise<VoteState | null> {
  const headers = token ? auth(token) : JSON_HEADERS;
  const { status, json } = await request(`${API}/repos/${CATALOG_REPO}/issues/${issue}`, { method: "GET", headers });
  if (status !== 200) return null;
  const up = Number(json?.reactions?.["+1"]) || 0;
  const down = Number(json?.reactions?.["-1"]) || 0;
  if (!login || !(up + down)) return { up, down, mine: null };
  const reactions = await request(`${API}/repos/${CATALOG_REPO}/issues/${issue}/reactions?per_page=100`, {
    method: "GET",
    headers,
  });
  const own = (Array.isArray(reactions.json) ? reactions.json : []).find(
    (reaction: any) =>
      String(reaction?.user?.login).toLowerCase() === login.toLowerCase() &&
      (reaction?.content === "+1" || reaction?.content === "-1"),
  );
  return { up, down, mine: typeof own?.id === "number" ? { vote: own.content, id: own.id } : null };
}

/** Add a 👍 or 👎 to the submission issue; returns the reaction id or null. */
export async function addVote(token: string, issue: number, vote: Vote): Promise<number | null> {
  const { status, json } = await request(`${API}/repos/${CATALOG_REPO}/issues/${issue}/reactions`, {
    method: "POST",
    headers: { ...auth(token), "Content-Type": "application/json" },
    body: JSON.stringify({ content: vote }),
  });
  return (status === 200 || status === 201) && typeof json?.id === "number" ? json.id : null;
}

export async function removeVote(token: string, issue: number, reaction: number): Promise<boolean> {
  const { status } = await request(`${API}/repos/${CATALOG_REPO}/issues/${issue}/reactions/${reaction}`, {
    method: "DELETE",
    headers: auth(token),
  });
  return status === 204;
}

export type SubmissionStatus =
  | { state: "reviewing" }
  | { state: "published" }
  | { state: "needs_review"; problems: string[] }
  | { state: "unknown" };

/** Where a submission stands, from its labels and the workflow's comment. */
export async function submissionStatus(token: string | null, issue: number): Promise<SubmissionStatus> {
  const headers = token ? auth(token) : JSON_HEADERS;
  const { status, json } = await request(`${API}/repos/${CATALOG_REPO}/issues/${issue}`, { method: "GET", headers });
  if (status !== 200 || !json) return { state: "unknown" };
  const labels: string[] = (json.labels || []).map((label: any) => String(label?.name || ""));
  if (labels.includes("catalog-approved")) return { state: "published" };
  if (!labels.includes("catalog-needs-review")) return { state: "reviewing" };
  const comments = await request(`${API}/repos/${CATALOG_REPO}/issues/${issue}/comments?per_page=50`, {
    method: "GET",
    headers,
  });
  const review = [...(Array.isArray(comments.json) ? comments.json : [])]
    .reverse()
    .find((comment: any) => String(comment?.body || "").startsWith("The automatic review found problems"));
  const problems = String(review?.body || "")
    .split("\n")
    .filter((line) => line.startsWith("- "))
    .map((line) => line.slice(2).trim());
  return { state: "needs_review", problems };
}
