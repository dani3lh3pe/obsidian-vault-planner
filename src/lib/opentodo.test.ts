import { describe, expect, it } from "vitest";
import { getOpentodoErrorMessage, OpentodoApiError, TimeoutError } from "./errors";
import {
  isSharedProject,
  mapOpentodoTasks,
  readMe,
  parseServerUrl,
  readOpentodoResponse,
  readProjects,
  readTasks,
  taskWebUrl,
  type OpentodoTaskData,
} from "./opentodo";

describe("parseServerUrl", () => {
  it("takes https://host[:port], a trailing slash and spaces being ignored", () => {
    expect(parseServerUrl("https://todo.example.ts.net:8446")).toBe("https://todo.example.ts.net:8446");
    expect(parseServerUrl(" https://Todo.Example.ts.net:8446/ ")).toBe("https://todo.example.ts.net:8446");
    expect(parseServerUrl("https://todo.example.net")).toBe("https://todo.example.net");
  });

  it("refuses http, a path, a query, a user and an impossible port", () => {
    expect(parseServerUrl("http://todo.example.net")).toBeNull();
    expect(parseServerUrl("https://todo.example.net/api/v1")).toBeNull();
    expect(parseServerUrl("https://todo.example.net/?task=1")).toBeNull();
    expect(parseServerUrl("https://me@todo.example.net")).toBeNull();
    expect(parseServerUrl("https://todo.example.net:0")).toBeNull();
    expect(parseServerUrl("https://todo.example.net:70000")).toBeNull();
    expect(parseServerUrl("")).toBeNull();
  });
});

describe("taskWebUrl", () => {
  it("opens the task by ?task=", () => {
    expect(taskWebUrl("https://todo.example.net:8446", "a b")).toBe("https://todo.example.net:8446/?task=a%20b");
  });
});

describe("readOpentodoResponse", () => {
  const refused = (status: number, code?: string): OpentodoApiError => {
    try {
      readOpentodoResponse(status, code === undefined ? "<html>Bad Gateway</html>" : JSON.stringify({ error: { code, message: "…" } }));
    } catch (error) {
      if (error instanceof OpentodoApiError) return error;
    }
    throw new Error("expected an OpentodoApiError");
  };

  it("returns the JSON body of a 2xx", () => {
    expect(readOpentodoResponse(200, '{"tasks":[]}')).toEqual({ tasks: [] });
  });

  it("reads a 2xx that is not JSON as the wrong address", () => {
    expect(refused(200)).toMatchObject({ kind: "notFound" });
  });

  it("classifies the refusals of decision 19", () => {
    expect(refused(401, "unauthorized")).toMatchObject({ kind: "auth", code: "unauthorized" });
    expect(refused(403, "insufficient_scope")).toMatchObject({ kind: "scope" });
    expect(refused(403, "writes_disabled_by_owner")).toMatchObject({ kind: "writesOff" });
    expect(refused(403, "writes_disabled_by_user")).toMatchObject({ kind: "writesOff" });
    expect(refused(429, "rate_limited")).toMatchObject({ kind: "rateLimit" });
    expect(refused(404)).toMatchObject({ kind: "notFound" });
    expect(refused(404, "not_found")).toMatchObject({ kind: "gone", code: "not_found" });
    expect(refused(403, "token_restricted")).toMatchObject({ kind: "restricted" });
    expect(refused(502)).toMatchObject({ kind: "unavailable", code: null });
    expect(refused(403, "forbidden")).toMatchObject({ kind: "other", code: "forbidden" });
  });
});

describe("readTasks and readProjects", () => {
  it("reads the fields the plugin needs, as the server sends them, and counts entries without an id", () => {
    const read = readTasks({
      tasks: [
        { id: "t1", title: "Buy milk", project_id: null, parent_id: null, assignee_id: "u1", completed_at: null, deleted_at: null, priority: 1, due: { date: "2026-12-09", time: "18:00" }, extra: 1 },
        { id: "t2", title: "Report", project_id: "p1", parent_id: "t1", completed_at: 1796661300833, deleted_at: 1, recurrence: "every week", due: null },
        { title: "no id" },
        "junk",
      ],
    });
    expect(read).toEqual({
      tasks: [
        { id: "t1", title: "Buy milk", projectId: null, parentId: null, assigneeId: "u1", completedAt: null, deleted: false, recurring: false, due: "2026-12-09", priority: 1 },
        { id: "t2", title: "Report", projectId: "p1", parentId: "t1", assigneeId: null, completedAt: 1796661300833, deleted: true, recurring: true, due: null, priority: 4 },
      ],
      droppedCount: 2,
    });
    expect(readProjects({ projects: [{ id: "p1", name: "Work", archived: true }, { id: "p2" }] })).toEqual([
      { id: "p1", name: "Work", archived: true },
      { id: "p2", name: "", archived: false },
    ]);
  });

  it("fails a body of another shape", () => {
    expect(() => readTasks({ items: [] })).toThrow(OpentodoApiError);
    expect(() => readProjects(null)).toThrow(OpentodoApiError);
  });
});

describe("mapOpentodoTasks", () => {
  const task = (overrides: Partial<OpentodoTaskData>): OpentodoTaskData => ({
    id: "t",
    title: "T",
    projectId: null,
    parentId: null,
    assigneeId: null,
    completedAt: null,
    deleted: false,
    recurring: false,
    due: null,
    priority: 4,
    ...overrides,
  });
  const projects = [
    { id: "p1", name: "Work", archived: false },
    { id: "p2", name: "Old", archived: true },
  ];

  it("lists open top-level tasks, Inbox, recurring and unknown projects included", () => {
    const mapped = mapOpentodoTasks([task({ id: "inbox" }), task({ id: "work", projectId: "p1" }), task({ id: "series", recurring: true }), task({ id: "gone", projectId: "p9" })], projects, "me");
    expect(mapped.map((t) => [t.id, t.listed, t.project, t.isRecurring])).toEqual([
      ["inbox", true, "Inbox", false],
      ["work", true, "Work", false],
      ["series", true, "Inbox", true],
      ["gone", true, null, false],
    ]);
    expect(mapped[0]).toMatchObject({ source: "opentodo", customer: "OpenTodo", status: " ", isWaiting: false, scheduled: null });
  });

  it("keeps completed tasks for the blocks, leaves deleted ones out, lists no subtask or archived project", () => {
    const mapped = mapOpentodoTasks(
      [task({ id: "done", completedAt: 5 }), task({ id: "trash", deleted: true }), task({ id: "sub", parentId: "inbox" }), task({ id: "old", projectId: "p2" })],
      projects,
      "me",
    );
    expect(mapped.map((t) => [t.id, t.status, t.listed])).toEqual([
      ["done", "x", true],
      ["sub", " ", false],
      ["old", " ", false],
    ]);
  });

  it("maps the priority 1–4 to high, medium, low, none and takes due.date as the date", () => {
    const mapped = mapOpentodoTasks([1, 2, 3, 4, 7].map((priority) => task({ id: `p${priority}`, priority, due: "2026-12-10" })), [], "me");
    expect(mapped.map((t) => t.priority)).toEqual(["high", "medium", "low", "none", "none"]);
    expect(mapped[0].due).toBe("2026-12-10");
  });

  it("changes the etag on a tick-off and when a series moves on", () => {
    const [open] = mapOpentodoTasks([task({ due: "2026-12-10" })], [], "me");
    const [done] = mapOpentodoTasks([task({ due: "2026-12-10", completedAt: 5 })], [], "me");
    const [moved] = mapOpentodoTasks([task({ due: "2026-12-17" })], [], "me");
    expect(new Set([open.etag, done.etag, moved.etag]).size).toBe(3);
  });

  it("lists only tasks assigned to the token's account or to nobody (decision 37)", () => {
    const mapped = mapOpentodoTasks([task({ id: "mine", assigneeId: "me" }), task({ id: "free" }), task({ id: "theirs", assigneeId: "ada" })], [], "me");
    expect(mapped.map((t) => [t.id, t.listed])).toEqual([
      ["mine", true],
      ["free", true],
      ["theirs", false],
    ]);
  });
});

describe("readMe", () => {
  it("reads the account id, and fails without one", () => {
    expect(readMe({ user: { id: "u1", name: "D" }, auth: {} })).toBe("u1");
    expect(() => readMe({ auth: {} })).toThrow(OpentodoApiError);
  });
});

describe("isSharedProject", () => {
  it("is shared with more than one member, and when the answer is not readable", () => {
    expect(isSharedProject({ members: [{ userId: "me" }] })).toBe(false);
    expect(isSharedProject({ members: [{ userId: "me" }, { userId: "ada" }] })).toBe(true);
    expect(isSharedProject({ members: [] })).toBe(true);
    expect(isSharedProject({})).toBe(true);
    expect(isSharedProject(null)).toBe(true);
  });
});

describe("getOpentodoErrorMessage", () => {
  it("asks for Tailscale when the server cannot be reached", () => {
    expect(getOpentodoErrorMessage(new Error("net::ERR_NAME_NOT_RESOLVED"))).toMatch(/Tailscale/u);
    expect(getOpentodoErrorMessage(new TimeoutError())).toMatch(/Tailscale/u);
  });

  it("names the settings for a missing setup or a refused token, never the raw answer", () => {
    expect(getOpentodoErrorMessage(new OpentodoApiError(0, "setup"))).toMatch(/settings/u);
    expect(getOpentodoErrorMessage(new OpentodoApiError(401, "auth", "unauthorized"))).not.toMatch(/unauthorized/u);
    expect(getOpentodoErrorMessage(new OpentodoApiError(403, "scope"))).toMatch(/"Assistant" token/u);
    expect(getOpentodoErrorMessage(new OpentodoApiError(403, "writesOff"))).toMatch(/Changes to my tasks/u);
  });
});
