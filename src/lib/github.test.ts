import { describe, expect, it } from "vitest";
import { getGithubErrorMessage, GithubApiError, TimeoutError } from "./errors";
import {
  closeIssueRequest,
  githubDue,
  issueWebUrl,
  mapGithubItems,
  parseProjectUrl,
  projectRequest,
  readGithubResponse,
  readProjectPage,
} from "./github";

/** One project item as the read query returns it (shape verified live, 2026-12-04). */
const item = (overrides: Record<string, unknown> = {}, content: Record<string, unknown> = {}): Record<string, unknown> => ({
  type: "ISSUE",
  isArchived: false,
  content: {
    id: "I_kwDOAAA1",
    title: "Prepare the board meeting",
    url: "https://github.com/acme/management/issues/9",
    state: "OPEN",
    updatedAt: "2026-12-03T09:00:00Z",
    assignees: { totalCount: 1, nodes: [{ login: "Me" }] },
    ...content,
  },
  status: { name: "Up next" },
  due: null,
  week: null,
  ...overrides,
});

const map = (nodes: unknown[]) => mapGithubItems(nodes, "me", "Management");

describe("parseProjectUrl", () => {
  it("takes an organisation project, a view, a slash or a query being ignored", () => {
    const project = { org: "acme", number: 9 };
    expect(parseProjectUrl("https://github.com/orgs/acme/projects/9")).toEqual(project);
    expect(parseProjectUrl("https://github.com/orgs/acme/projects/9/views/2")).toEqual(project);
    expect(parseProjectUrl(" https://github.com/orgs/acme/projects/9/ ")).toEqual(project);
    expect(parseProjectUrl("https://github.com/orgs/acme/projects/9/views/2?filterQuery=x")).toEqual(project);
  });

  it("refuses user projects, other hosts and junk", () => {
    expect(parseProjectUrl("https://github.com/users/me/projects/1")).toBeNull();
    expect(parseProjectUrl("http://github.com/orgs/acme/projects/9")).toBeNull();
    expect(parseProjectUrl("https://github.com.evil.example/orgs/acme/projects/9")).toBeNull();
    expect(parseProjectUrl("https://github.com/orgs/acme/projects/0")).toBeNull();
    expect(parseProjectUrl("https://github.com/orgs/acme/projects/9/settings")).toBeNull();
    expect(parseProjectUrl("")).toBeNull();
  });
});

describe("request bodies", () => {
  it("read a page of 100 after the cursor", () => {
    const body = projectRequest({ org: "acme", number: 9 }, "CUR");
    expect(body.variables).toEqual({ org: "acme", number: 9, first: 100, after: "CUR" });
    expect(body.query).toContain('fieldValueByName(name: "Fällig")');
    expect(body.query).not.toContain("mutation");
  });

  it("close the issue as completed, and change nothing else", () => {
    const body = closeIssueRequest("I_1");
    expect(body.variables).toEqual({ id: "I_1" });
    expect(body.query).toContain("closeIssue(input: { issueId: $id, stateReason: COMPLETED })");
    expect(body.query).not.toMatch(/updateProjectV2|updateIssue|addProjectV2/u);
  });
});

describe("readGithubResponse", () => {
  const fail = (status: number, body: unknown, headers: Record<string, string> = {}) => {
    try {
      readGithubResponse(status, headers, typeof body === "string" ? body : JSON.stringify(body));
    } catch (error) {
      return error instanceof GithubApiError ? error.kind : "not a GithubApiError";
    }
    return "no error";
  };

  it("returns the data of a clean answer", () => {
    expect(readGithubResponse(200, {}, JSON.stringify({ data: { viewer: { login: "me" } } }))).toEqual({ viewer: { login: "me" } });
  });

  it("fails on any GraphQL error at HTTP 200, partial data or not", () => {
    expect(fail(200, { data: { organization: { projectV2: null } }, errors: [{ type: "NOT_FOUND", message: "Could not resolve" }] })).toBe("notFound");
    expect(fail(200, { errors: [{ type: "FORBIDDEN", message: "Resource not accessible by personal access token" }] })).toBe("forbidden");
    expect(fail(200, { errors: [{ type: "INSUFFICIENT_SCOPES", message: "requires read:project" }] })).toBe("forbidden");
    expect(fail(200, { errors: [{ type: "RESOURCE_LIMITS_EXCEEDED", message: "x" }] })).toBe("other");
  });

  it("keeps the data when every error is about one item, which the mapping then counts", () => {
    const data = { viewer: { login: "me" }, organization: { projectV2: { title: "P", items: { nodes: [null] } } } };
    const itemError = { type: "FORBIDDEN", path: ["organization", "projectV2", "items", "nodes", 0, "content"], message: "not accessible" };
    expect(readGithubResponse(200, {}, JSON.stringify({ data, errors: [itemError] }))).toEqual(data);
    expect(fail(200, { data, errors: [itemError, { type: "FORBIDDEN", path: ["organization", "projectV2"] }] })).toBe("forbidden");
    expect(map(readProjectPage(data).nodes).droppedCount).toBe(1);
  });

  it("reads a refused token and every form of rate limit", () => {
    expect(fail(401, { message: "Bad credentials", status: "401" })).toBe("auth");
    expect(fail(200, { errors: [{ type: "RATE_LIMITED", message: "API rate limit exceeded" }] })).toBe("rateLimit");
    expect(fail(403, { message: "API rate limit exceeded for 1.2.3.4." })).toBe("rateLimit");
    expect(fail(403, { message: "x" }, { "x-ratelimit-remaining": "0" })).toBe("rateLimit");
    expect(fail(403, { message: "secondary" }, { "Retry-After": "60" })).toBe("rateLimit");
    expect(fail(429, "")).toBe("rateLimit");
  });

  it("tolerates a plain-text refusal and a body without data", () => {
    expect(fail(403, "Request forbidden by administrative rules. Please make sure your request has a User-Agent header")).toBe("forbidden");
    expect(fail(502, "<html>bad gateway</html>")).toBe("unavailable");
    expect(fail(503, "maintenance", { "retry-after": "120" })).toBe("unavailable");
    expect(fail(200, "not json")).toBe("other");
  });

  it("does not take the last allowed request for a rate limit", () => {
    expect(readGithubResponse(200, { "x-ratelimit-remaining": "0" }, JSON.stringify({ data: {} }))).toEqual({});
  });
});

describe("readProjectPage", () => {
  it("reads who the token is, the title, the items and the next cursor", () => {
    const page = readProjectPage({
      viewer: { login: "me" },
      organization: { projectV2: { title: " Management ", items: { pageInfo: { hasNextPage: true, endCursor: "C2" }, nodes: [{}] } } },
    });
    expect(page).toEqual({ viewer: "me", title: "Management", nodes: [{}], next: "C2" });
  });

  it("stops on the last page and calls a missing project not found", () => {
    const last = readProjectPage({ viewer: { login: "me" }, organization: { projectV2: { title: "P", items: { pageInfo: { hasNextPage: false, endCursor: "C" }, nodes: [] } } } });
    expect(last.next).toBeNull();
    expect(() => readProjectPage({ viewer: { login: "me" }, organization: { projectV2: null } })).toThrow(GithubApiError);
    expect(() => readProjectPage({ viewer: null, organization: { projectV2: { title: "P", items: { nodes: [] } } } })).toThrow(GithubApiError);
  });
});

describe("githubDue", () => {
  it("takes Fällig first", () => {
    expect(githubDue({ date: "2026-12-09" }, { startDate: "2026-12-07", duration: 7 })).toBe("2026-12-09");
  });

  it("falls back to the iteration's last day, across a month and a year", () => {
    expect(githubDue(null, { startDate: "2026-12-07", duration: 7 })).toBe("2026-12-13");
    expect(githubDue({}, { startDate: "2026-12-28", duration: 7 })).toBe("2027-01-03");
    expect(githubDue(null, { startDate: "2026-11-30", duration: 1 })).toBe("2026-11-30");
  });

  it("gives no date for nothing usable", () => {
    expect(githubDue(null, null)).toBeNull();
    expect(githubDue({ date: "soon" }, { startDate: "2026-12-07", duration: 0 })).toBeNull();
    expect(githubDue(null, { startDate: "2026-12-07T00:00:00Z", duration: 7 })).toBeNull();
  });
});

describe("mapGithubItems", () => {
  it("maps an issue for the list", () => {
    const { tasks, droppedCount } = map([item({ week: { startDate: "2026-12-07", duration: 7 } })]);
    expect(droppedCount).toBe(0);
    expect(tasks).toEqual([
      {
        source: "github",
        id: "I_kwDOAAA1",
        etag: "2026-12-03T09:00:00Z",
        url: "https://github.com/acme/management/issues/9",
        description: "Prepare the board meeting",
        status: " ",
        priority: "none",
        due: "2026-12-13",
        scheduled: null,
        isWaiting: false,
        customer: "GitHub",
        project: "Management",
        mine: true,
        othersAssigned: 0,
      },
    ]);
  });

  it("keeps everyone's issues, marking Daniel's case-insensitively and counting the others", () => {
    const { tasks } = map([
      item({}, { assignees: { totalCount: 3, nodes: [{ login: "ME" }, { login: "anna" }, { login: "bob" }] } }),
      item({}, { id: "I_2", assignees: { totalCount: 1, nodes: [{ login: "anna" }] } }),
      item({}, { id: "I_3", assignees: { totalCount: 0, nodes: [] } }),
    ]);
    expect(tasks.map((task) => [task.mine, task.othersAssigned])).toEqual([
      [true, 2],
      [false, 1],
      [false, 0],
    ]);
  });

  it("maps the Status, and reads closed or Done as done", () => {
    const status = (name: string | null, state = "OPEN") =>
      map([item({ status: name === null ? null : { name } }, { state })]).tasks[0];
    expect(status("Backlog").status).toBe(" ");
    expect(status("Up next").status).toBe(" ");
    expect(status(null).status).toBe(" ");
    expect(status("Something new").status).toBe(" ");
    expect(status("In Progress").status).toBe("/");
    expect([status("Blocked").status, status("Blocked").isWaiting]).toEqual([" ", true]);
    expect(status("Done").status).toBe("x");
    expect([status("In Progress", "CLOSED").status, status("Blocked", "CLOSED").isWaiting]).toEqual(["x", false]);
  });

  it("skips pull requests, drafts and archived items silently, and counts what it cannot read", () => {
    const { tasks, droppedCount } = map([
      { type: "PULL_REQUEST", isArchived: false, content: {} },
      { type: "DRAFT_ISSUE", isArchived: false, content: {} },
      item({ isArchived: true }),
      { type: "REDACTED", isArchived: false, content: null },
      item({ content: null }),
      item({}, { id: "" }),
      "junk",
      item(),
    ]);
    expect(tasks).toHaveLength(1);
    expect(droppedCount).toBe(4);
  });

  it("marks nothing as Daniel's when the viewer is unknown", () => {
    expect(mapGithubItems([item()], "", "P").tasks[0].mine).toBe(false);
  });
});

describe("issueWebUrl", () => {
  it("opens github.com only", () => {
    expect(issueWebUrl("https://github.com/acme/r/issues/1")).toBe("https://github.com/acme/r/issues/1");
    expect(issueWebUrl("https://evil.example/x")).toBeNull();
    expect(issueWebUrl("javascript:alert(1)")).toBeNull();
  });
});

describe("getGithubErrorMessage", () => {
  it("speaks plain GitHub, never raw JSON and never Microsoft", () => {
    const texts = (["auth", "forbidden", "notFound", "rateLimit", "unavailable", "other"] as const).map((kind) =>
      getGithubErrorMessage(new GithubApiError(400, kind)),
    );
    expect(texts[0]).toContain("GitHub token invalid or expired");
    expect(texts[0]).toContain("settings");
    expect(texts[1]).toContain("lacks access");
    expect(texts[2]).toContain("GitHub project not found, or the token cannot see it");
    expect(texts[3]).toContain("rate limit");
    expect(getGithubErrorMessage(new TimeoutError())).toContain("GitHub did not answer");
    expect(getGithubErrorMessage(new Error("net::ERR_INTERNET_DISCONNECTED"))).toContain("No connection to GitHub");
    expect(getGithubErrorMessage("x")).toBe("Unexpected error accessing GitHub.");
    for (const text of [...texts, getGithubErrorMessage(new TimeoutError())]) {
      expect(text).not.toMatch(/Microsoft|\{/u);
    }
  });
});
