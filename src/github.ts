import { requestUrl, type App } from "obsidian";
import { GITHUB_GRAPHQL_URL, GITHUB_USER_AGENT, MAX_GITHUB_PAGES, REQUEST_TIMEOUT_MS, SECRET_GITHUB_TOKEN } from "./config";
import { GithubApiError, withTimeout } from "./lib/errors";
import {
  closeIssueRequest,
  mapGithubItems,
  parseProjectUrl,
  projectRequest,
  readGithubResponse,
  readProjectPage,
  type GithubSnapshot,
} from "./lib/github";

/**
 * The one door to GitHub (M12): one URL, `requestUrl`, a token from secretStorage (Invariants 5, 6).
 * No retry and no refresh: a refused token is pasted anew in the settings.
 */
export class GithubClient {
  constructor(
    private readonly app: App,
    private readonly projectUrl: () => string,
  ) {}

  /** null: none on this device. There is no public deleteSecret; "" reads as none (auth.ts). */
  get token(): string | null {
    const value = this.app.secretStorage.getSecret(SECRET_GITHUB_TOKEN);
    return value === null || value.trim() === "" ? null : value.trim();
  }

  set token(value: string) {
    this.app.secretStorage.setSecret(SECRET_GITHUB_TOKEN, value.trim());
  }

  /** A project URL that parses and a token: without both nothing is read. */
  get configured(): boolean {
    return parseProjectUrl(this.projectUrl()) !== null && this.token !== null;
  }

  private async send(body: unknown): Promise<unknown> {
    const token = this.token;
    if (token === null) throw new GithubApiError(401, "auth");
    const response = await withTimeout(
      requestUrl({
        url: GITHUB_GRAPHQL_URL,
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": GITHUB_USER_AGENT },
        contentType: "application/json",
        body: JSON.stringify(body),
        // The refusal's body says why; with throw: true requestUrl would drop it.
        throw: false,
      }),
      REQUEST_TIMEOUT_MS,
    );
    return readGithubResponse(response.status, response.headers, response.text);
  }

  /** Every issue of the project, page after page up to the limit. A failing page fails the read. */
  async readProject(): Promise<GithubSnapshot> {
    const project = parseProjectUrl(this.projectUrl());
    if (project === null) throw new GithubApiError(0, "notFound");
    const nodes: unknown[] = [];
    let viewer = "";
    let title = "";
    let after: string | null = null;
    for (let page = 0; page < MAX_GITHUB_PAGES; page += 1) {
      const read = readProjectPage(await this.send(projectRequest(project, after)));
      if (page === 0) ({ viewer, title } = read);
      nodes.push(...read.nodes);
      after = read.next;
      if (after === null) break;
    }
    const { tasks, droppedCount } = mapGithubItems(nodes, viewer, title);
    return { tasks, droppedCount, truncated: after !== null };
  }

  /** The one GitHub write (Invariant 9). */
  async closeIssue(issueId: string): Promise<void> {
    await this.send(closeIssueRequest(issueId));
  }
}
