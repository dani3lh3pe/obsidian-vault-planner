/** Graph's `showAs`. "unknown" covers a value Graph adds after this was written. */
export type ShowAs = "free" | "tentative" | "busy" | "oof" | "workingElsewhere" | "unknown";

/** One calendar entry, normalized: wall-clock strings already resolved to instants. */
export interface CalendarEvent {
  id: string;
  subject: string;
  start: Date;
  end: Date;
  isAllDay: boolean;
  isCancelled: boolean;
  showAs: ShowAs;
  /** "none" | "organizer" | "accepted" | "declined" | … */
  responseStatus: string;
  /** The task property's raw value ("<vaultName>|<blockId>"), or null for anything else. */
  taskLink: string | null;
  /** Outlook category names, in the event's order; the first one with a colour tints it. */
  categories: string[];
}

/** A half-open span of time, [start, end). */
export interface TimeRange {
  start: Date;
  end: Date;
}

/** Graph error response body. */
export interface GraphErrorResponse {
  error: {
    code: string;
    message: string;
  };
}

export type Priority = "highest" | "high" | "medium" | "none" | "low" | "lowest";

/** One checkbox line of a note, as the index saw it. */
export interface VaultTask {
  path: string;
  /** 0-based line at index time. For opening the file only — writes locate by text. */
  line: number;
  /** The line exactly as indexed, without its line ending. */
  raw: string;
  /** The checkbox character: " " open, "/" in progress, "x" done, … */
  status: string;
  /** Text left of the Tasks fields, block link removed. Still carries links and old `[aufwand::]` notes. */
  description: string;
  priority: Priority;
  /** yyyy-mm-dd from 📅, or null. */
  due: string | null;
  /**
   * yyyy-mm-dd from ⏳, or null. Read only, as the list's date where 📅 is missing — never written,
   * never the plan status (Invariant 1).
   */
  scheduled: string | null;
  blockId: string | null;
  isWaiting: boolean;
  isRecurring: boolean;
  customer: string;
  project: string | null;
}

/** The two folders that name a customer (M11), chosen in the settings; null is "(none)". */
export interface CustomerFolders {
  /** Every subfolder is a customer. */
  customerFolder: string | null;
  /** The folder itself is one customer. */
  ownFolder: string | null;
}

/**
 * A Planner task assigned to the signed-in user. Resolved on every read, never stored. Carries the
 * list fields under the same names as VaultTask, so groups, sorting and filters apply as they are.
 */
export interface PlannerTask {
  source: "planner";
  id: string;
  /** From the last read; every PATCH sends it as If-Match. */
  etag: string;
  planId: string;
  bucketId: string | null;
  /** The title. */
  description: string;
  /** In the vault's checkbox alphabet: " " open, "/" in progress (1–99 %), "x" done. */
  status: string;
  priority: Priority;
  due: string | null;
  scheduled: null;
  isWaiting: false;
  customer: string;
  /** The plan's title, or null while it is unknown. */
  project: string | null;
  /**
   * How many OTHER people the task is assigned to: completing it closes it for them too. null when
   * the assignments could not be read — treated as shared, never as "only me".
   */
  othersAssigned: number | null;
}

/**
 * A task from the personal account's Microsoft To Do (M9). Read on every refresh, never stored;
 * the same list fields as VaultTask and PlannerTask.
 */
export interface TodoTask {
  source: "todo";
  id: string;
  listId: string;
  /** From the last read. Sent as If-Match only once M9.0 shows To Do honours it (spec no. 29). */
  etag: string | null;
  /** The title. */
  description: string;
  /** " " open, "/" in progress; completed tasks are not in the list at all. */
  status: string;
  priority: Priority;
  due: string | null;
  scheduled: null;
  /** waitingOnOthers and deferred: nothing to plan today (spec no. 10). */
  isWaiting: boolean;
  isRecurring: boolean;
  customer: string;
  /** The list's name. */
  project: string;
  /** A shared list: completing closes the task for everyone, so a dialog asks first. */
  shared: boolean;
}

/**
 * An issue of the GitHub Project (M12). The snapshot holds every issue of the project, so a block
 * knows its state; the list shows only `mine`. The same list fields as the other sources.
 */
export interface GithubTask {
  source: "github";
  /** The issue's node id: survives a transfer to another repo, and is what closeIssue takes. */
  id: string;
  /** The issue's `updatedAt`: the write mark holds until a read shows another. */
  etag: string;
  /** The issue on github.com. */
  url: string;
  /** The title. */
  description: string;
  /** " " open, "/" In Progress, "x" closed or Status Done. */
  status: string;
  priority: "none";
  /** `Fällig`, else the last day of the `Woche` iteration. */
  due: string | null;
  scheduled: null;
  /** Status Blocked. */
  isWaiting: boolean;
  customer: string;
  /** The project's title. */
  project: string;
  /** Assigned to the token's user. */
  mine: boolean;
  /** How many OTHER people it is assigned to: closing it closes it for them too. */
  othersAssigned: number;
}

/**
 * A task of the self-hosted OpenTodo (M13). The snapshot holds every task that is not deleted, so a
 * block knows "completed"; the list shows only `listed`. The same list fields as the other sources.
 */
export interface OpentodoTask {
  source: "opentodo";
  id: string;
  /** `completed_at` and `due.date`: the write mark holds until a read shows another. */
  etag: string;
  /** The title. */
  description: string;
  /** " " open, "x" completed. */
  status: string;
  priority: Priority;
  /** `due.date`. */
  due: string | null;
  scheduled: null;
  isWaiting: false;
  /** No checkbox: ticked off in OpenTodo (spec M13, decision 9). */
  isRecurring: boolean;
  customer: string;
  /** The project's name, "Inbox" without a project, null when the answer does not name it. */
  project: string | null;
  /** null: the Inbox, never shared. */
  projectId: string | null;
  /** Neither a subtask nor in an archived project nor assigned to someone else. */
  listed: boolean;
}

export type AnyTask = VaultTask | PlannerTask | TodoTask | GithubTask | OpentodoTask;

export interface PlannerBucket {
  id: string;
  name: string;
}

/** One of our own blocks, as found in the calendar. */
export interface Block {
  eventId: string;
  start: Date;
  end: Date;
}

/** Derived on every render from the calendar — never stored. */
export type PlanStatus =
  | { kind: "planned"; next: Block }
  | { kind: "past"; last: Block }
  | { kind: "unplanned" };
