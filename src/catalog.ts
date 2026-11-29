/** Where the community catalog lives: static files in the plugin's repository. */
export const CATALOG_REPO = "Antonioescp/decky-game-profiles";
export const CATALOG_BRANCH = "main";
export const CATALOG_BASE = `https://raw.githubusercontent.com/${CATALOG_REPO}/${CATALOG_BRANCH}/catalog`;

export const catalogUrl = (key: string) =>
  key === "index" ? `${CATALOG_BASE}/index.json` : `${CATALOG_BASE}/games/${encodeURIComponent(key)}.json`;

export const issueUrl = (issue: number) => `https://github.com/${CATALOG_REPO}/issues/${issue}`;

/** A new issue with the profile form filled in (GitHub prefills form fields by id). */
export function submissionUrl(code: string, title: string, details: string) {
  const query = new URLSearchParams({ template: "profile.yml", title: `[profile] ${title}`, code, details });
  return `https://github.com/${CATALOG_REPO}/issues/new?${query.toString()}`;
}
