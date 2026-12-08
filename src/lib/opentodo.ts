import { OpentodoApiError, type OpentodoFailure } from "./errors";
import { isRecord } from "./odata";

/**
 * A self-hosted OpenTodo server (M13): its address, its answers, which tasks the list shows. Shape
 * and meaning only — opentodo.ts sends. REST API `/api/v1`, read on 2026-12-07 against 1.16.
 */

/**
 * The server's address as `https://host[:port]`: a trailing slash is stripped, anything else — a
 * path, `http`, a query, a user — is null. Only https: the token travels in every request.
 */
export function parseServerUrl(url: string): string | null {
  const match = /^https:\/\/([A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?)(?::(\d{1,5}))?\/?$/u.exec(url.trim());
  if (match === null) return null;
  const port = match[2];
  if (port !== undefined && (Number(port) < 1 || Number(port) > 65535)) return null;
  return `https://${match[1].toLowerCase()}${port === undefined ? "" : `:${port}`}`;
}

/** The web app opens a task from `?task=<id>` (derived from its code, checked by the M13.0 probe). */
export function taskWebUrl(server: string, taskId: string): string {
  return `${server}/?task=${encodeURIComponent(taskId)}`;
}

/**
 * The answer's JSON body, or an OpentodoApiError. Refusals carry `{error: {code, message}}`. A 2xx
 * that is not JSON is some other web server at that address, like a 404: the URL is wrong.
 */
export function readOpentodoResponse(status: number, text: string): unknown {
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    // A proxy's or another server's HTML page.
  }
  if (status >= 200 && status < 300) {
    if (body === null) throw new OpentodoApiError(status, "notFound");
    return body;
  }
  const error = isRecord(body) && isRecord(body.error) ? body.error : null;
  const code = error !== null && typeof error.code === "string" ? error.code : null;
  let kind: OpentodoFailure = "other";
  // tailscale serve answers 502 while the container is down.
  if (status >= 500) kind = "unavailable";
  else if (status === 429) kind = "rateLimit";
  else if (status === 401) kind = "auth";
  else if (status === 403 && code === "insufficient_scope") kind = "scope";
  // An agent token while the owner's or the user's assistant switch is off.
  else if (status === 403 && (code === "writes_disabled_by_owner" || code === "writes_disabled_by_user")) kind = "writesOff";
  else if (status === 404) kind = "notFound";
  throw new OpentodoApiError(status, kind, code);
}

/** What the plugin reads of a task. Unknown fields are ignored: within 1.x the API only grows. */
export interface OpentodoTaskData {
  id: string;
  title: string;
  projectId: string | null;
  parentId: string | null;
  completed: boolean;
  deleted: boolean;
  recurring: boolean;
}

export interface OpentodoProjectData {
  id: string;
  name: string;
  archived: boolean;
}

const optionalString = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);

/** `{tasks: […]}`; an entry without an id is skipped, a body of another shape fails the read. */
export function readTasks(body: unknown): OpentodoTaskData[] {
  if (!isRecord(body) || !Array.isArray(body.tasks)) throw new OpentodoApiError(200, "other");
  return body.tasks.flatMap((task: unknown): OpentodoTaskData[] => {
    if (!isRecord(task) || typeof task.id !== "string") return [];
    return [
      {
        id: task.id,
        title: typeof task.title === "string" ? task.title : "",
        projectId: optionalString(task.project_id),
        parentId: optionalString(task.parent_id),
        completed: task.completed_at !== null && task.completed_at !== undefined,
        deleted: task.deleted_at !== null && task.deleted_at !== undefined,
        recurring: optionalString(task.recurrence) !== null,
      },
    ];
  });
}

/** `{projects: […]}`, the same way. */
export function readProjects(body: unknown): OpentodoProjectData[] {
  if (!isRecord(body) || !Array.isArray(body.projects)) throw new OpentodoApiError(200, "other");
  return body.projects.flatMap((project: unknown): OpentodoProjectData[] => {
    if (!isRecord(project) || typeof project.id !== "string") return [];
    return [{ id: project.id, name: typeof project.name === "string" ? project.name : "", archived: project.archived === true }];
  });
}

/**
 * The tasks the list shows (spec M13, decisions 2 and 30): open, not deleted, no subtask, not in an
 * archived project. A project the answer does not name keeps its tasks.
 */
export function listableTasks(tasks: readonly OpentodoTaskData[], projects: readonly OpentodoProjectData[]): OpentodoTaskData[] {
  const archived = new Set(projects.filter((project) => project.archived).map((project) => project.id));
  return tasks.filter(
    (task) => !task.completed && !task.deleted && task.parentId === null && (task.projectId === null || !archived.has(task.projectId)),
  );
}
