import { STATUS_LOOKBACK_DAYS, STATUS_WINDOW_DAYS } from "../config";
import { isGithubTask } from "./github";
import { isOpentodoTask } from "./opentodo";
import { isPlannerTask } from "./planner";
import { isTodoTask } from "./todo";
import type { AnyTask, Block, CalendarEvent, PlanStatus, TimeRange } from "./types";

/**
 * Which task is planned, derived from the calendar on every render — never stored. The event's
 * extended property is the only link: "<vaultName>|<blockId>" for a vault task, "planner:<taskId>"
 * for a Planner task, "todo:<taskId>", "github:<issueId>" and "opentodo:<taskId>" likewise — none needs a vault write.
 */

/**
 * A Planner task is the same in every vault, so its link carries no vault name: the test vault and
 * the live vault share one calendar and must agree on it. Never confused with a vault link — block
 * ids are [a-zA-Z0-9-] and a Windows folder name cannot hold ":".
 */
const PLANNER_KEY = "planner:";

export function plannerKey(taskId: string): string {
  return `${PLANNER_KEY}${taskId}`;
}

export function plannerIdOf(key: string): string | null {
  return key.startsWith(PLANNER_KEY) && key.length > PLANNER_KEY.length ? key.slice(PLANNER_KEY.length) : null;
}

/** A To Do task's link (M9): vault-independent like Planner's. Its blocks live in the private calendar. */
const TODO_KEY = "todo:";

export function todoKey(taskId: string): string {
  return `${TODO_KEY}${taskId}`;
}

export function todoIdOf(key: string): string | null {
  return key.startsWith(TODO_KEY) && key.length > TODO_KEY.length ? key.slice(TODO_KEY.length) : null;
}

/** A GitHub issue's link (M12): vault-independent, its node id. Its blocks live in the work calendar. */
const GITHUB_KEY = "github:";

export function githubKey(issueId: string): string {
  return `${GITHUB_KEY}${issueId}`;
}

export function githubIdOf(key: string): string | null {
  return key.startsWith(GITHUB_KEY) && key.length > GITHUB_KEY.length ? key.slice(GITHUB_KEY.length) : null;
}

/** An OpenTodo task's link (M13): vault-independent, its id. Its blocks live in the private calendar. */
const OPENTODO_KEY = "opentodo:";

export function opentodoKey(taskId: string): string {
  return `${OPENTODO_KEY}${taskId}`;
}

export function opentodoIdOf(key: string): string | null {
  return key.startsWith(OPENTODO_KEY) && key.length > OPENTODO_KEY.length ? key.slice(OPENTODO_KEY.length) : null;
}

/** The key a task's blocks carry — null for a vault task that was never booked. */
export function linkKey(task: AnyTask): string | null {
  if (isPlannerTask(task)) return plannerKey(task.id);
  if (isTodoTask(task)) return todoKey(task.id);
  if (isGithubTask(task)) return githubKey(task.id);
  if (isOpentodoTask(task)) return opentodoKey(task.id);
  return task.blockId;
}

/**
 * The key an event links to: a block id only for THIS vault (the test vault shares the calendar),
 * a Planner, To Do, GitHub or OpenTodo key in any vault.
 */
export function parseTaskLink(link: string | null, vaultName: string): string | null {
  if (link === null) return null;
  if (plannerIdOf(link) !== null || todoIdOf(link) !== null || githubIdOf(link) !== null || opentodoIdOf(link) !== null) return link;
  const prefix = `${vaultName}|`;
  return link.startsWith(prefix) && link.length > prefix.length ? link.slice(prefix.length) : null;
}

/** Monday of the current week, 00:00 local. */
export function weekStart(now: Date): Date {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  return start;
}

/**
 * STATUS_LOOKBACK_DAYS before today, 00:00 local, to STATUS_WINDOW_DAYS after this Monday. Counted
 * in calendar days, not milliseconds, so a DST change inside the window cannot shift it by an hour.
 */
export function statusWindow(now: Date): TimeRange {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - STATUS_LOOKBACK_DAYS);
  const end = weekStart(now);
  end.setDate(end.getDate() + STATUS_WINDOW_DAYS);
  return { start, end };
}

/** One read covers what is on screen AND what the status needs, so paging never changes the status. */
export function fetchRange(displayed: TimeRange, now: Date): TimeRange {
  const status = statusWindow(now);
  return {
    start: new Date(Math.min(displayed.start.getTime(), status.start.getTime())),
    end: new Date(Math.max(displayed.end.getTime(), status.end.getTime())),
  };
}

function overlaps(item: { start: Date; end: Date }, range: TimeRange): boolean {
  return item.start.getTime() < range.end.getTime() && item.end.getTime() > range.start.getTime();
}

export function inRange<T extends { start: Date; end: Date }>(items: readonly T[], range: TimeRange): T[] {
  return items.filter((item) => overlaps(item, range));
}

/** Our blocks per block id inside `range`, sorted by start. A cancelled entry is not a plan. */
export function blocksByTask(
  events: readonly CalendarEvent[],
  vaultName: string,
  range: TimeRange,
): Map<string, Block[]> {
  const result = new Map<string, Block[]>();
  for (const event of events) {
    if (event.isCancelled || !overlaps(event, range)) continue;
    const blockId = parseTaskLink(event.taskLink, vaultName);
    if (blockId === null) continue;
    const list = result.get(blockId) ?? [];
    list.push({ eventId: event.id, start: event.start, end: event.end });
    result.set(blockId, list);
  }
  for (const list of result.values()) list.sort((a, b) => a.start.getTime() - b.start.getTime());
  return result;
}

/**
 * planned: a block that has not ended (running counts). past: blocks, all over — the task is
 * overdue until it is planned again, no button needed. unplanned: no block in the window.
 */
export function planStatus(blocks: readonly Block[] | undefined, now: Date): PlanStatus {
  if (blocks === undefined || blocks.length === 0) return { kind: "unplanned" };
  const next = blocks.find((block) => block.end.getTime() > now.getTime());
  if (next !== undefined) return { kind: "planned", next };
  return { kind: "past", last: blocks[blocks.length - 1] };
}
