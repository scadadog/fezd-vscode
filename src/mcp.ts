import * as child_process from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import { CLI_BIN, PRODUCT_NAME } from "./brand";
import { activeProfile, allowControlMcp, clientPathSetting, gatewayUrl, profileLabel } from "./config";
import { logLine } from "./log";
import type { SecretStore } from "./secrets";

const PROVIDER_ID = "scadadog-fezd";
const CONNECTION_FILE = "mcp.env";

type McpStdioCtor = new (
  label: string,
  command: string,
  args?: string[],
  env?: Record<string, string | number | null>,
  version?: string
) => unknown;

interface McpLm {
  registerMcpServerDefinitionProvider: (
    id: string,
    provider: {
      onDidChangeMcpServerDefinitions?: vscode.Event<void>;
      provideMcpServerDefinitions: () => unknown[] | Thenable<unknown[]>;
      resolveMcpServerDefinition?: (server: unknown) => unknown | Thenable<unknown>;
    }
  ) => vscode.Disposable;
}

/**
 * Registers stdio CLI MCP after a successful connection check.
 * Tools stay in the CLI; this extension only points the editor at that process.
 */
export class McpRegistration implements vscode.Disposable {
  private readonly didChange = new vscode.EventEmitter<void>();
  private provider?: vscode.Disposable;
  private enabled = false;
  private command = CLI_BIN;
  private args: string[] = [];

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly secrets: SecretStore
  ) {}

  connectionFilePath(): string {
    return path.join(this.context.globalStorageUri.fsPath, CONNECTION_FILE);
  }

  async restoreIfPossible(): Promise<void> {
    const current = this.connectionFilePath();
    const legacy = path.join(this.context.globalStorageUri.fsPath, "mcp.fezd.env");
    if (!fs.existsSync(current) && fs.existsSync(legacy)) {
      try {
        fs.renameSync(legacy, current);
      } catch {
        /* keep going */
      }
    }
    if (!fs.existsSync(current)) {
      return;
    }
    try {
      await this.registerFromActiveProfile();
    } catch (err) {
      logLine("warn", mcpError(err));
    }
  }

  async registerAfterHealth(): Promise<void> {
    await this.registerFromActiveProfile();
    vscode.window.showInformationMessage(`${PRODUCT_NAME}: agent tools connected for ${profileLabel(activeProfile())}.`);
  }

  async unregister(): Promise<void> {
    this.enabled = false;
    this.args = [];
    try {
      if (fs.existsSync(this.connectionFilePath())) {
        fs.unlinkSync(this.connectionFilePath());
      }
    } catch (err) {
      logLine("warn", `Could not remove agent connection file: ${mcpError(err)}`);
    }
    this.didChange.fire();
    logLine("info", "Agent tools disconnected.");
  }

  dispose(): void {
    this.provider?.dispose();
    this.didChange.dispose();
  }

  private async registerFromActiveProfile(): Promise<void> {
    const id = activeProfile();
    const url = gatewayUrl(id);
    const token = ((await this.secrets.getToken(id)) ?? "").trim();
    if (!url) {
      throw new Error(`Set the ${profileLabel(id)} service URL, then Sign in.`);
    }
    if (!token) {
      throw new Error(`No API key for ${profileLabel(id)}. Run ${PRODUCT_NAME}: Sign in.`);
    }

    const client = resolveCli();
    const conn = this.writeConnectionFile(url, token);
    this.command = client;
    this.args = ["mcp", "--connection", conn];
    if (allowControlMcp()) {
      this.args.push("--allow-control");
    }
    this.enabled = true;
    this.ensureProvider();
    this.didChange.fire();
    logLine("info", `Agent tools: ${this.command} ${this.args.join(" ")}`);
  }

  private writeConnectionFile(url: string, token: string): string {
    const dir = this.context.globalStorageUri.fsPath;
    fs.mkdirSync(dir, { recursive: true });
    const file = this.connectionFilePath();
    // CLI still reads these env names.
    const body = `FEZD_URL=${url}\nFEZD_TOKEN=${token}\n`;
    fs.writeFileSync(file, body, { encoding: "utf8", mode: 0o600 });
    try {
      fs.chmodSync(file, 0o600);
    } catch {
      /* Windows */
    }
    return file;
  }

  private ensureProvider(): void {
    if (this.provider) {
      return;
    }
    const vscodeNs = vscode as unknown as { McpStdioServerDefinition?: McpStdioCtor; lm?: McpLm };
    const Ctor = vscodeNs.McpStdioServerDefinition;
    const lm = vscodeNs.lm;
    if (!Ctor || !lm?.registerMcpServerDefinitionProvider) {
      logLine(
        "warn",
        "This editor cannot auto-register agent tools. Add a stdio MCP server that runs the SCADADOG CLI (`mcp --connection <file>`)."
      );
      const conn = this.connectionFilePath();
      void vscode.window.showWarningMessage(
        `${PRODUCT_NAME} wrote a connection file. Point MCP at: ${this.command} mcp --connection ${conn}`
      );
      return;
    }

    this.provider = lm.registerMcpServerDefinitionProvider(PROVIDER_ID, {
      onDidChangeMcpServerDefinitions: this.didChange.event,
      provideMcpServerDefinitions: () => {
        if (!this.enabled) {
          return [];
        }
        return [new Ctor(PRODUCT_NAME, this.command, this.args)];
      }
    });
  }
}

export function resolveCli(): string {
  const configured = clientPathSetting();
  if (configured) {
    if (!fs.existsSync(configured)) {
      throw new Error(
        `CLI path is '${configured}' but that file does not exist. Install the SCADADOG CLI or clear the setting.`
      );
    }
    return configured;
  }

  const found =
    whichOnPath(process.platform === "win32" ? `${CLI_BIN}.exe` : CLI_BIN) ?? whichOnPath(CLI_BIN);
  if (!found) {
    throw new Error(
      "SCADADOG CLI was not found on PATH. Install it from GitHub Releases and optionally set its path in Settings. Agent tools use that CLI; this extension does not ship them."
    );
  }
  return found;
}

function whichOnPath(bin: string): string | undefined {
  const cmd = process.platform === "win32" ? "where" : "which";
  try {
    const out = child_process.execFileSync(cmd, [bin], { encoding: "utf8" }).trim();
    const first = out.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 0);
    if (first && fs.existsSync(first)) {
      return first;
    }
  } catch {
    /* not on PATH */
  }
  const extra = process.platform === "win32" ? [] : ["/usr/local/bin", path.join(os.homedir(), "bin")];
  for (const dir of extra) {
    const candidate = path.join(dir, bin);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function mcpError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
