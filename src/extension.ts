import * as vscode from "vscode";
import { McpRegistration } from "./mcp";
import { SecretStore } from "./secrets";
import { createStatusBar } from "./statusBar";
import { registerCommands } from "./commands";

export function activate(context: vscode.ExtensionContext): void {
  const secrets = new SecretStore(context.secrets);
  const mcp = new McpRegistration(context, secrets);
  context.subscriptions.push(mcp);
  createStatusBar(context);
  registerCommands(context, secrets, mcp);
  void mcp.restoreIfPossible();
}

export function deactivate(): void {
  /* no-op */
}
