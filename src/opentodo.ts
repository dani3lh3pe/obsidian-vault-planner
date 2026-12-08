import { requestUrl, type App } from "obsidian";
import { OPENTODO_API_PATH, REQUEST_TIMEOUT_MS, SECRET_OPENTODO_TOKEN } from "./config";
import { OpentodoApiError, withTimeout } from "./lib/errors";
import { parseServerUrl, readOpentodoResponse, readProjects, readTasks, type OpentodoProjectData, type OpentodoTaskData } from "./lib/opentodo";

/**
 * The one door to the OpenTodo server (M13): the server URL from the settings, `requestUrl`, an agent
 * token from secretStorage (Invariants 5, 6). Reads only, so far; no retry, a refused token is pasted
 * anew in the settings.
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
  async get(path: string): Promise<unknown> {
    const server = this.server;
    const token = this.token;
    if (server === null || token === null) throw new OpentodoApiError(0, "setup");
    const response = await withTimeout(
      requestUrl({
        url: `${server}${OPENTODO_API_PATH}${path}`,
        method: "GET",
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        // The refusal's body says why; with throw: true requestUrl would drop it.
        throw: false,
      }),
      REQUEST_TIMEOUT_MS,
    );
    return readOpentodoResponse(response.status, response.text);
  }

  async readTasks(): Promise<OpentodoTaskData[]> {
    return readTasks(await this.get("/tasks"));
  }

  async readProjects(): Promise<OpentodoProjectData[]> {
    return readProjects(await this.get("/projects"));
  }
}
