import { requestUrl, type App } from "obsidian";
import { OPENTODO_API_PATH, REQUEST_TIMEOUT_MS, SECRET_OPENTODO_TOKEN } from "./config";
import { OpentodoApiError, withTimeout } from "./lib/errors";
import {
  isSharedProject,
  mapOpentodoTasks,
  parseServerUrl,
  readOpentodoResponse,
  readMe,
  readProjects,
  readTasks,
  type OpentodoProjectData,
  type OpentodoSnapshot,
  type OpentodoTaskData,
} from "./lib/opentodo";

/**
 * The one door to the OpenTodo server (M13): the server URL from the settings, `requestUrl`, an agent
 * token from secretStorage (Invariants 5, 6). Reads, and the one write of Invariant 10; no retry, a
 * refused token is pasted anew in the settings.
 */
export class OpentodoClient {
  constructor(
    private readonly app: App,
    private readonly serverUrl: () => string,
  ) {}

  /** null: none on this device. There is no public deleteSecret; "" reads as none (auth.ts). */
  get token(): string | null {
    const value = this.app.secretStorage.getSecret(SECRET_OPENTODO_TOKEN);
    return value === null || value.trim() === "" ? null : value.trim();
  }

  set token(value: string) {
    this.app.secretStorage.setSecret(SECRET_OPENTODO_TOKEN, value.trim());
  }

  /** `https://host[:port]`, or null for a URL the settings flag. */
  get server(): string | null {
    return parseServerUrl(this.serverUrl());
  }

  /** A valid server URL and a token: without both nothing is sent. */
  get configured(): boolean {
    return this.server !== null && this.token !== null;
  }

  /** The decoded body of `GET /api/v1<path>`, or an OpentodoApiError. */
  get(path: string): Promise<unknown> {
    return this.send("GET", path);
  }

  private async send(method: "GET" | "PATCH", path: string, body?: unknown): Promise<unknown> {
    const server = this.server;
    const token = this.token;
    if (server === null || token === null) throw new OpentodoApiError(0, "setup");
    const response = await withTimeout(
      requestUrl({
        url: `${server}${OPENTODO_API_PATH}${path}`,
        method,
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        ...(body === undefined ? {} : { contentType: "application/json", body: JSON.stringify(body) }),
        // The refusal's body says why; with throw: true requestUrl would drop it.
        throw: false,
      }),
      REQUEST_TIMEOUT_MS,
    );
    return readOpentodoResponse(response.status, response.text);
  }

  async readTasks(): Promise<{ tasks: OpentodoTaskData[]; droppedCount: number }> {
    return readTasks(await this.get("/tasks"));
  }

  async readProjects(): Promise<OpentodoProjectData[]> {
    return readProjects(await this.get("/projects"));
  }

  /**
   * Who the token is, tasks and projects in parallel: one read of the list.
   * shortcut: every completed task ever comes along (for the block states), so the answer grows with
   * the years; once it is slow, read completed ones with `completed_after` = the status window only.
   */
  async readSnapshot(): Promise<OpentodoSnapshot> {
    const [me, { tasks, droppedCount }, projects] = await Promise.all([this.get("/me").then(readMe), this.readTasks(), this.readProjects()]);
    return { tasks: mapOpentodoTasks(tasks, projects, me), droppedCount, truncated: false };
  }

  /** Only on the tick, never on a read (spec M13, decision 10). */
  async isProjectShared(projectId: string): Promise<boolean> {
    return isSharedProject(await this.get(`/projects/${encodeURIComponent(projectId)}/members`));
  }

  /** The one OpenTodo write (Invariant 10): complete the task. Nothing else of it. */
  async completeTask(taskId: string): Promise<void> {
    await this.send("PATCH", `/tasks/${encodeURIComponent(taskId)}`, { completed_at: Date.now() });
  }
}
