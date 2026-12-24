import * as vscode from "vscode";
import { PRODUCT_NAME } from "./brand";
import { activeProfile, profileLabel } from "./config";

export function createStatusBar(context: vscode.ExtensionContext): vscode.StatusBarItem {
  const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  item.command = "fezd.switchEnvironment";
  item.tooltip = `Switch ${PRODUCT_NAME} between Online (hosted Control Expert) and Local (plant PLC)`;
  context.subscriptions.push(item);

  const refresh = () => {
    item.text = `${PRODUCT_NAME}: ${profileLabel(activeProfile())}`;
    item.show();
  };
  refresh();
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("fezd.activeProfile")) {
        refresh();
      }
    })
  );
  return item;
}
