import { describe, expect, it } from "vitest";
import { getOpentodoErrorMessage, OpentodoApiError, TimeoutError } from "./errors";
import { listableTasks, parseServerUrl, readOpentodoResponse, readProjects, readTasks, taskWebUrl, type OpentodoTaskData } from "./opentodo";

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
    expect(refused(404, "not_found")).toMatchObject({ kind: "notFound" });
    expect(refused(502)).toMatchObject({ kind: "unavailable", code: null });
    expect(refused(403, "forbidden")).toMatchObject({ kind: "other", code: "forbidden" });
  });
});

describe("readTasks and readProjects", () => {
  it("reads the fields the plugin needs, as the server sends them", () => {
    const tasks = readTasks({
      tasks: [
        { id: "t1", title: "Buy milk", project_id: null, parent_id: null, completed_at: null, deleted_at: null, recurrence: null, extra: 1 },
        { id: "t2", title: "Report", project_id: "p1", parent_id: "t1", completed_at: 1796661300833, deleted_at: 1, recurrence: "every week" },
        { title: "no id" },
        "junk",
      ],
    });
    expect(tasks).toEqual([
      { id: "t1", title: "Buy milk", projectId: null, parentId: null, completed: false, deleted: false, recurring: false },
      { id: "t2", title: "Report", projectId: "p1", parentId: "t1", completed: true, deleted: true, recurring: true },
    ]);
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

describe("listableTasks", () => {
  const task = (overrides: Partial<OpentodoTaskData>): OpentodoTaskData => ({
    id: "t",
    title: "T",
    projectId: null,
    parentId: null,
    completed: false,
    deleted: false,
    recurring: false,
    ...overrides,
  });

  it("keeps open top-level tasks, Inbox, recurring and unknown projects included", () => {
    const tasks = [task({ id: "inbox" }), task({ id: "work", projectId: "p1" }), task({ id: "series", recurring: true }), task({ id: "gone", projectId: "p9" })];
    expect(listableTasks(tasks, [{ id: "p1", name: "Work", archived: false }]).map((t) => t.id)).toEqual(["inbox", "work", "series", "gone"]);
  });

  it("drops completed, deleted, subtasks and tasks of archived projects", () => {
    const tasks = [
      task({ id: "done", completed: true }),
      task({ id: "trash", deleted: true }),
      task({ id: "sub", parentId: "inbox" }),
      task({ id: "old", projectId: "p2" }),
    ];
    expect(listableTasks(tasks, [{ id: "p2", name: "Old", archived: true }])).toEqual([]);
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
    expect(getOpentodoErrorMessage(new OpentodoApiError(403, "scope"))).toMatch(/agent token/u);
    expect(getOpentodoErrorMessage(new OpentodoApiError(403, "writesOff"))).toMatch(/Changes to my tasks/u);
  });
});
