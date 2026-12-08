import { Modal, Notice, type App } from "obsidian";
import { getOpentodoErrorMessage, OpentodoApiError, TimeoutError } from "./lib/errors";
import { isRecord } from "./lib/odata";
import { mapOpentodoTasks, taskWebUrl } from "./lib/opentodo";
import type { OpentodoTask } from "./lib/types";
import type { OpentodoClient } from "./opentodo";

/**
 * ponytail: the M13.0 probe (implementation plan M13) — one command that shows whether Obsidian on
 * Windows reaches the OpenTodo server through the tailnet, and whether `?task=<id>` opens a task.
 * It only reads. It goes once the answers are in the plan.
 */

/** The plain-language text plus what only a report reader needs: status, server code, raw message. */
const failure = (error: unknown): string => {
  const detail =
    error instanceof OpentodoApiError
      ? `HTTP ${error.status}, ${error.kind}${error.code === null ? "" : `, ${error.code}`}`
      : error instanceof TimeoutError
        ? "timeout after 30 s"
        : error instanceof Error
          ? error.message
          : String(error);
  return `${getOpentodoErrorMessage(error)} [${detail}]`;
};

interface ProbeResult {
  report: string;
  first: OpentodoTask | null;
}

async function runProbe(client: OpentodoClient): Promise<ProbeResult> {
  // Never the address nor a title: the report goes into the chat, its answers into git.
  const lines = [`Server URL: ${client.server === null ? "not set" : "set"}`];
  let account = "";
  try {
    const me = await client.get("/me");
    account = isRecord(me) && isRecord(me.user) && typeof me.user.id === "string" ? me.user.id : "";
    const auth = isRecord(me) && isRecord(me.auth) ? me.auth : {};
    const scope = typeof auth.scope === "string" ? auth.scope : "?";
    const writes = typeof auth.writes_allowed === "boolean" ? String(auth.writes_allowed) : "?";
    const denied = typeof auth.writes_denied === "string" ? ` (${auth.writes_denied})` : "";
    lines.push(`Reachable: yes. Token scope: ${scope}${scope === "agent" ? "" : " (expected: agent, \"Assistant\" in OpenTodo)"}. Writes allowed: ${writes}${denied}.`);
  } catch (error) {
    lines.push(`Reachable: NO. ${failure(error)}`);
    return { report: lines.join("\n"), first: null };
  }
  try {
    const { tasks } = await client.readTasks();
    const projects = await client.readProjects();
    const listed = mapOpentodoTasks(tasks, projects, account).filter((task) => task.listed && task.status === " ");
    lines.push(
      `Projects: ${projects.length}, archived ${projects.filter((project) => project.archived).length}.`,
      `Tasks: ${tasks.length} in all, ${listed.length} listed (open, top level, not archived, assigned to you or nobody).`,
      `Listed: ${listed.filter((task) => task.isRecurring).length} recurring, ${listed.filter((task) => task.projectId === null).length} in the Inbox.`,
    );
    const first = listed[0] ?? null;
    lines.push(first === null ? "No listed task to open." : "First listed task found — use the button to open it.");
    return { report: lines.join("\n"), first };
  } catch (error) {
    lines.push(`Reading tasks failed. ${failure(error)}`);
    return { report: lines.join("\n"), first: null };
  }
}

/** Fields and methods carry probe names: Modal has members obsidian.d.ts does not list. */
export class OpentodoProbeModal extends Modal {
  constructor(
    app: App,
    private readonly client: OpentodoClient,
  ) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText("M13.0 probe: OpenTodo");
    this.contentEl.empty();
    this.contentEl.createEl("p", { text: "Reading from the OpenTodo server…" });
    void runProbe(this.client).then((result) => this.renderProbe(result));
  }

  private renderProbe({ report, first }: ProbeResult): void {
    this.contentEl.empty();
    const area = this.contentEl.createEl("textarea", { attr: { readonly: "", rows: "10" } });
    area.value = report;
    area.style.width = "100%";
    const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
    const server = this.client.server;
    if (first !== null && server !== null) {
      buttons
        .createEl("button", { text: "Open first task in OpenTodo" })
        .addEventListener("click", () => window.open(taskWebUrl(server, first.id)));
    }
    buttons.createEl("button", { text: "Copy", cls: "mod-cta" }).addEventListener("click", () => {
      navigator.clipboard.writeText(report).then(
        () => new Notice("Report copied."),
        () => new Notice("Copying failed — please select and copy."),
      );
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
