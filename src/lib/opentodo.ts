import { OPENTODO_LABEL } from "../config";
import { OpentodoApiError, type OpentodoFailure } from "./errors";
import { isRecord } from "./odata";
import type { AnyTask, OpentodoTask, Priority } from "./types";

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
  // A token limited to chosen workspaces: OpenTodo refuses it `/me`, which the list needs.
  else if (status === 403 && code === "token_restricted") kind = "restricted";
  // An agent token while the owner's or the user's assistant switch is off.
  else if (status === 403 && (code === "writes_disabled_by_owner" || code === "writes_disabled_by_user")) kind = "writesOff";
  // Only a 404 that is not OpenTodo's own (another web server) means a wrong URL; with its code it
  // is a task or project that no longer exists.
  else if (status === 404) kind = code === null ? "notFound" : "gone";
  throw new OpentodoApiError(status, kind, code);
}

export function isOpentodoTask(task: AnyTask): task is OpentodoTask {
  return "source" in task && task.source === "opentodo";
}

/** Every task that is not deleted, so a block knows "completed"; the list shows only `listed`. */
export interface OpentodoSnapshot {
  tasks: OpentodoTask[];
  /** Entries without an id. Surfaced, never swallowed. */
  droppedCount: number;
  /** The API has no pages: nothing is ever cut. */
  truncated: false;
}

/** What the plugin reads of a task. Unknown fields are ignored: within 1.x the API only grows. */
export interface OpentodoTaskData {
  id: string;
  title: string;
  projectId: string | null;
  parentId: string | null;
  /** The account it is assigned to, or null. */
  assigneeId: string | null;
  /** Unix ms, or null while open. */
  completedAt: number | null;
  deleted: boolean;
  recurring: boolean;
  /** `due.date`; the time is ignored (spec M13, decision 14). */
  due: string | null;
  /** 1 highest … 4 default. */
  priority: number;
}

export interface OpentodoProjectData {
  id: string;
  name: string;
  archived: boolean;
}

const optionalString = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);
const DAY = /^\d{4}-\d{2}-\d{2}$/u;

/** `{tasks: […]}`; an entry without an id is counted, a body of another shape fails the read. */
export function readTasks(body: unknown): { tasks: OpentodoTaskData[]; droppedCount: number } {
  if (!isRecord(body) || !Array.isArray(body.tasks)) throw new OpentodoApiError(200, "other");
  const tasks = body.tasks.flatMap((task: unknown): OpentodoTaskData[] => {
    if (!isRecord(task) || typeof task.id !== "string" || task.id === "") return [];
    const due = isRecord(task.due) && typeof task.due.date === "string" && DAY.test(task.due.date) ? task.due.date : null;
    return [
      {
        id: task.id,
        title: typeof task.title === "string" ? task.title : "",
        projectId: optionalString(task.project_id),
        parentId: optionalString(task.parent_id),
        assigneeId: optionalString(task.assignee_id),
        completedAt: typeof task.completed_at === "number" ? task.completed_at : null,
        deleted: task.deleted_at !== null && task.deleted_at !== undefined,
        recurring: optionalString(task.recurrence) !== null,
        due,
        priority: typeof task.priority === "number" ? task.priority : 4,
      },
    ];
  });
  return { tasks, droppedCount: body.tasks.length - tasks.length };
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
 * `GET /me` -> the token's account id. Without it no task assigned to Daniel would be listed: the
 * read fails instead of showing a list that says nothing.
 */
export function readMe(body: unknown): string {
  const user = isRecord(body) ? body.user : null;
  if (!isRecord(user) || typeof user.id !== "string" || user.id === "") throw new OpentodoApiError(200, "other");
  return user.id;
}

/** OpenTodo's 1 is its highest; Daniel's mapping (spec M13, decision 17). */
const PRIORITY: Record<number, Priority> = { 1: "high", 2: "medium", 3: "low" };

/**
 * Tasks and projects -> entries (spec M13, decisions 2, 14–17, 27, 30). A deleted task is left out,
 * so its block reads "Task not found"; a completed one stays, so its block reads "completed". Listed:
 * no subtask, not in an archived project, assigned to `me` or to nobody (decision 37). A project the
 * answer does not name keeps its tasks.
 */
export function mapOpentodoTasks(tasks: readonly OpentodoTaskData[], projects: readonly OpentodoProjectData[], me: string): OpentodoTask[] {
  const byId = new Map(projects.map((project) => [project.id, project]));
  return tasks
    .filter((task) => !task.deleted)
    .map((task): OpentodoTask => {
      const project = task.projectId === null ? undefined : byId.get(task.projectId);
      return {
        source: "opentodo",
        id: task.id,
        // No updated_at: both change on a tick-off, also when a series moves on (decision 27).
        etag: `${task.completedAt ?? ""}|${task.due ?? ""}`,
        description: task.title.trim() === "" ? "(untitled)" : task.title.trim(),
        status: task.completedAt === null ? " " : "x",
        priority: PRIORITY[task.priority] ?? "none",
        due: task.due,
        scheduled: null,
        isWaiting: false,
        isRecurring: task.recurring,
        customer: OPENTODO_LABEL,
        project: task.projectId === null ? "Inbox" : project?.name || null,
        projectId: task.projectId,
        listed: task.parentId === null && project?.archived !== true && (task.assigneeId === null || task.assigneeId === me),
      };
    });
}

/**
 * `GET /projects/{id}/members` -> shared or not (decision 10): more than one member. An answer of
 * another shape counts as shared — the dialog is the only guard of the write.
 */
export function isSharedProject(body: unknown): boolean {
  return !isRecord(body) || !Array.isArray(body.members) || body.members.length !== 1;
}
