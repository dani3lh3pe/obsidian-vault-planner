import { GITHUB_FIELDS, GITHUB_LABEL, GITHUB_PAGE_SIZE, GITHUB_STATUS } from "../config";
import { GithubApiError, type GithubFailure } from "./errors";
import { isRecord } from "./odata";
import { addDays } from "./time";
import type { AnyTask, GithubTask } from "./types";

/**
 * A GitHub Project (M12): the request bodies, the answers -> list entries. Shape and meaning only —
 * github.ts sends, the view decides. One endpoint, GraphQL, for the read and the one write.
 */

export function isGithubTask(task: AnyTask): task is GithubTask {
  return "source" in task && task.source === "github";
}

export interface GithubProject {
  org: string;
  number: number;
}

export interface GithubSnapshot {
  /** Every issue of the project; the list shows only `mine`. */
  tasks: GithubTask[];
  /** Items the token cannot read. Surfaced, never swallowed. */
  droppedCount: number;
  /** The page limit cut the project short: items are missing. */
  truncated: boolean;
}

/**
 * An organisation project's URL, as copied from the address bar: a view, a trailing slash, a
 * query or a fragment are ignored. Anything else — a user project included — is null.
 */
export function parseProjectUrl(url: string): GithubProject | null {
  const match = /^https:\/\/github\.com\/orgs\/([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)\/projects\/(\d+)(?:\/views\/\d+)?\/?(?:[?#].*)?$/u.exec(
    url.trim(),
  );
  if (match === null) return null;
  const number = Number(match[2]);
  return Number.isSafeInteger(number) && number > 0 ? { org: match[1], number } : null;
}

// shortcut: 20 assignees an issue; Daniel as the 21st would miss his card. Raise `first` if issues get crowded.
const PROJECT_QUERY = `query($org: String!, $number: Int!, $first: Int!, $after: String) {
  viewer { login }
  organization(login: $org) {
    projectV2(number: $number) {
      title
      items(first: $first, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          type
          isArchived
          content {
            ... on Issue {
              id
              title
              url
              state
              updatedAt
              assignees(first: 20) { totalCount nodes { login } }
            }
          }
          status: fieldValueByName(name: "${GITHUB_FIELDS.status}") { ... on ProjectV2ItemFieldSingleSelectValue { name } }
          due: fieldValueByName(name: "${GITHUB_FIELDS.due}") { ... on ProjectV2ItemFieldDateValue { date } }
          week: fieldValueByName(name: "${GITHUB_FIELDS.week}") { ... on ProjectV2ItemFieldIterationValue { startDate duration } }
        }
      }
    }
  }
}`;

/** One page of the project; `after` is the previous page's end cursor. */
export function projectRequest(project: GithubProject, after: string | null): { query: string; variables: Record<string, unknown> } {
  return { query: PROJECT_QUERY, variables: { org: project.org, number: project.number, first: GITHUB_PAGE_SIZE, after } };
}

/** The one GitHub write (Invariant 9): close as completed. Nothing else of the issue or project. */
export function closeIssueRequest(issueId: string): { query: string; variables: Record<string, unknown> } {
  return {
    query: "mutation($id: ID!) { closeIssue(input: { issueId: $id, stateReason: COMPLETED }) { issue { state } } }",
    variables: { id: issueId },
  };
}

function parseBody(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // GitHub answers some refusals in plain text (a missing User-Agent, for one).
    return null;
  }
}

/** An error about one project item (`organization.projectV2.items.nodes[n]…`), not the read. */
const isItemError = (error: unknown): boolean =>
  isRecord(error) && Array.isArray(error.path) && error.path[3] === "nodes" && typeof error.path[4] === "number";

/**
 * The answer's `data`, or a GithubApiError. GraphQL fails at HTTP 200 too: an `errors` entry fails
 * the request, unless every one is about a single item — GraphQL nulls that item, and the mapping
 * counts it as unreadable. `headers` as requestUrl gives them (lower case).
 */
export function readGithubResponse(status: number, headers: Record<string, string>, text: string): unknown {
  const body = parseBody(text);
  const errors = isRecord(body) && Array.isArray(body.errors) ? body.errors : [];
  if (status < 400 && errors.every(isItemError)) {
    if (isRecord(body) && isRecord(body.data)) return body.data;
    throw new GithubApiError(status, "other");
  }
  const header = (name: string): string | undefined =>
    Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1];
  const types = errors.map((error) => (isRecord(error) && typeof error.type === "string" ? error.type : ""));
  const messages = [
    ...errors.map((error) => (isRecord(error) && typeof error.message === "string" ? error.message : "")),
    isRecord(body) && typeof body.message === "string" ? body.message : "",
    body === null ? text : "",
  ].join("\n");

  let kind: GithubFailure = "other";
  // An outage first: a 503 may carry Retry-After too.
  if (status >= 500) kind = "unavailable";
  else if (
    status === 429 ||
    header("x-ratelimit-remaining") === "0" ||
    header("retry-after") !== undefined ||
    types.includes("RATE_LIMITED") ||
    /rate limit/iu.test(messages)
  ) {
    kind = "rateLimit";
  } else if (status === 401) kind = "auth";
  else if (status === 403 || types.includes("FORBIDDEN") || types.includes("INSUFFICIENT_SCOPES") || /not accessible/iu.test(messages)) {
    kind = "forbidden";
  } else if (status === 404 || types.includes("NOT_FOUND")) kind = "notFound";
  throw new GithubApiError(status, kind);
}

/** One page of the project read: who the token is, the project, its items, the next cursor. */
export function readProjectPage(data: unknown): { viewer: string; title: string; nodes: unknown[]; next: string | null } {
  const viewer = isRecord(data) && isRecord(data.viewer) && typeof data.viewer.login === "string" ? data.viewer.login : "";
  const organization = isRecord(data) ? data.organization : null;
  const project = isRecord(organization) ? organization.projectV2 : null;
  // Normally NOT_FOUND in `errors` already; a null without one means the same.
  if (!isRecord(project)) throw new GithubApiError(200, "notFound");
  // Without the token's login no issue would be Daniel's: an empty list that says nothing.
  if (viewer === "") throw new GithubApiError(200, "other");
  const items = isRecord(project.items) ? project.items : {};
  const pageInfo = isRecord(items.pageInfo) ? items.pageInfo : {};
  return {
    viewer,
    title: typeof project.title === "string" && project.title.trim() !== "" ? project.title.trim() : "GitHub Project",
    nodes: Array.isArray(items.nodes) ? items.nodes : [],
    next: pageInfo.hasNextPage === true && typeof pageInfo.endCursor === "string" ? pageInfo.endCursor : null,
  };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/u;

/** `Fällig`; else the iteration's last day, start + duration − 1 (duration in days). */
export function githubDue(due: unknown, week: unknown): string | null {
  if (isRecord(due) && typeof due.date === "string" && DAY.test(due.date)) return due.date;
  if (!isRecord(week) || typeof week.startDate !== "string" || !DAY.test(week.startDate)) return null;
  const { duration } = week;
  return typeof duration === "number" && Number.isInteger(duration) && duration > 0 ? addDays(week.startDate, duration - 1) : null;
}

/**
 * The project's items -> issues. Pull requests, drafts and archived items are not tasks and go
 * silently; an item the token cannot read (REDACTED, content null) or of the wrong shape is counted.
 */
export function mapGithubItems(nodes: readonly unknown[], viewer: string, project: string): { tasks: GithubTask[]; droppedCount: number } {
  const tasks: GithubTask[] = [];
  let droppedCount = 0;
  const me = viewer.toLowerCase();
  for (const node of nodes) {
    if (isRecord(node) && (node.isArchived === true || node.type === "PULL_REQUEST" || node.type === "DRAFT_ISSUE")) continue;
    const content = isRecord(node) ? node.content : null;
    if (
      !isRecord(node) ||
      node.type !== "ISSUE" ||
      !isRecord(content) ||
      typeof content.id !== "string" ||
      content.id === "" ||
      typeof content.url !== "string"
    ) {
      droppedCount += 1;
      continue;
    }
    const assignees = isRecord(content.assignees) ? content.assignees : {};
    const logins = (Array.isArray(assignees.nodes) ? assignees.nodes : [])
      .map((entry) => (isRecord(entry) && typeof entry.login === "string" ? entry.login.toLowerCase() : ""))
      .filter((login) => login !== "");
    const mine = me !== "" && logins.includes(me);
    const total = typeof assignees.totalCount === "number" ? Math.max(assignees.totalCount, logins.length) : logins.length;
    const statusName = isRecord(node.status) && typeof node.status.name === "string" ? node.status.name : null;
    const done = content.state === "CLOSED" || statusName === GITHUB_STATUS.done;
    tasks.push({
      source: "github",
      id: content.id,
      // Changes on the close and on any reopen: the write mark cannot wait for a state that came back.
      etag: typeof content.updatedAt === "string" ? content.updatedAt : "",
      url: content.url,
      description: typeof content.title === "string" && content.title.trim() !== "" ? content.title.trim() : "(untitled)",
      status: done ? "x" : statusName === GITHUB_STATUS.inProgress ? "/" : " ",
      priority: "none",
      due: githubDue(node.due, node.week),
      scheduled: null,
      isWaiting: !done && statusName === GITHUB_STATUS.blocked,
      customer: GITHUB_LABEL,
      project,
      mine,
      othersAssigned: total - (mine ? 1 : 0),
    });
  }
  return { tasks, droppedCount };
}

/** Only a github.com address is opened, and only on a click (Invariant 6). */
export function issueWebUrl(url: string): string | null {
  return url.startsWith("https://github.com/") ? url : null;
}
