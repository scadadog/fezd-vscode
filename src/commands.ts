import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { PRODUCT_NAME } from "./brand";
import { FezdClient, GatewayError } from "./client";
import {
  activeProfile,
  allowInsecureTls,
  artifactDirName,
  forceDeploy,
  gatewayUrl,
  plcAddress,
  plcPort,
  profileLabel,
  requestAccessUrl,
  runAfterDeploy,
  setActiveProfile,
  setGatewayUrl
} from "./config";
import { logLine, showLog } from "./log";
import type { McpRegistration } from "./mcp";
import type { SecretStore } from "./secrets";
import type { CreateSessionRequest, ProfileId } from "./types";
import { isArchiveFile, isProjectFile } from "./util";

export function registerCommands(
  context: vscode.ExtensionContext,
  secrets: SecretStore,
  mcp: McpRegistration
): void {
  context.subscriptions.push(
    vscode.commands.registerCommand("fezd.signIn", () => signIn(secrets, mcp)),
    vscode.commands.registerCommand("fezd.requestAccess", async () => {
      if ((await requestAccess()) === "key") {
        await enterApiKey(secrets, mcp);
      }
    }),
    vscode.commands.registerCommand("fezd.health", () => runHealth(secrets, mcp)),
    vscode.commands.registerCommand("fezd.setApiKey", () => enterApiKey(secrets, mcp)),
    vscode.commands.registerCommand("fezd.setAppPassword", () => setAppPassword(secrets)),
    vscode.commands.registerCommand("fezd.switchEnvironment", () => switchEnvironment()),
    vscode.commands.registerCommand("fezd.convertZefToStu", (uri?: vscode.Uri) =>
      convertZefToStu(secrets, uri)
    ),
    vscode.commands.registerCommand("fezd.deploy", (uri?: vscode.Uri) => deploy(secrets, uri))
  );
}

async function switchEnvironment(): Promise<void> {
  const pick = await vscode.window.showQuickPick(
    [
      {
        label: "Online",
        description: "Hosted Control Expert (simulator by default)",
        id: "hosted" as ProfileId
      },
      {
        label: "Local",
        description: "Plant PLC through a machine on your network",
        id: "onPrem" as ProfileId
      }
    ],
    { title: `${PRODUCT_NAME}: environment`, placeHolder: "Online (hosted) or Local (plant PLC)?" }
  );
  if (!pick) {
    return;
  }
  await setActiveProfile(pick.id);
  vscode.window.showInformationMessage(`${PRODUCT_NAME}: ${pick.label}`);
}

async function signIn(secrets: SecretStore, mcp: McpRegistration): Promise<void> {
  const id = await pickProfile("Sign in to which environment?");
  if (!id) {
    return;
  }
  await setActiveProfile(id);

  if (!(await ensureServiceUrl(id))) {
    return;
  }

  const next = await vscode.window.showQuickPick(
    [
      { label: "I have an API key", id: "key" },
      { label: "Request an API key", id: "request" }
    ],
    {
      title: `${PRODUCT_NAME}: ${profileLabel(id)}`,
      placeHolder: "Keys stay in editor secret storage. They are not written to settings.json."
    }
  );
  if (!next) {
    return;
  }
  if (next.id === "request") {
    if ((await requestAccess(id)) === "key") {
      await enterApiKey(secrets, mcp, id);
    }
    return;
  }
  await enterApiKey(secrets, mcp, id);
}

async function requestAccess(preset?: ProfileId): Promise<"key" | undefined> {
  const id = preset ?? (await pickProfile("Request a key for which environment?"));
  if (!id) {
    return;
  }
  await setActiveProfile(id);
  await ensureServiceUrl(id);

  const service = gatewayUrl(id) || "(set the service URL in Settings)";
  const env = profileLabel(id);
  const steps = [
    `1. Decide Online (hosted Control Expert) or Local (plant PLC). You chose ${env}.`,
    `2. Ask SCADADOG for an API key for that environment.`,
    `3. Run ${PRODUCT_NAME}: Sign in and paste the key.`,
    `4. Run ${PRODUCT_NAME}: Check connection.`
  ].join("\n");

  const openUrl = requestAccessUrl();
  const copy = "Copy request";
  const open = "Open request page";
  const signInNow = "I already have a key";
  const actions = openUrl ? [open, copy, signInNow] : [copy, signInNow];
  const choice = await vscode.window.showInformationMessage(
    `${PRODUCT_NAME} does not create keys inside the editor.\n\n${steps}`,
    { modal: true },
    ...actions
  );
  if (choice === copy) {
    await vscode.env.clipboard.writeText(
      `Please issue an API key.\nEnvironment: ${env}\nService: ${service}\n`
    );
    vscode.window.showInformationMessage("Request copied to the clipboard.");
  }
  if (choice === open && openUrl) {
    await vscode.env.openExternal(vscode.Uri.parse(openUrl));
  }
  if (choice === signInNow) {
    return "key";
  }
  return undefined;
}

async function ensureServiceUrl(id: ProfileId): Promise<boolean> {
  let url = gatewayUrl(id);
  if (url) {
    return true;
  }
  const value = await vscode.window.showInputBox({
    title: `${PRODUCT_NAME}: ${profileLabel(id)} service URL`,
    prompt:
      id === "onPrem"
        ? "HTTPS URL of the machine that talks to your PLC (often https://127.0.0.1:8443)."
        : "HTTPS URL of the hosted Control Expert service.",
    value: id === "onPrem" ? "https://127.0.0.1:8443" : "https://",
    ignoreFocusOut: true
  });
  if (value === undefined) {
    return false;
  }
  url = value.trim();
  if (!url) {
    vscode.window.showErrorMessage("A service URL is required.");
    return false;
  }
  if (!/^https?:\/\//i.test(url)) {
    vscode.window.showErrorMessage("URL must start with https:// (or http:// for lab only).");
    return false;
  }
  await setGatewayUrl(id, url);
  return true;
}

async function enterApiKey(
  secrets: SecretStore,
  mcp: McpRegistration,
  preset?: ProfileId
): Promise<void> {
  const id = preset ?? (await pickProfile("Which environment should store this API key?"));
  if (!id) {
    return;
  }
  const value = await vscode.window.showInputBox({
    title: `${PRODUCT_NAME}: API key (${profileLabel(id)})`,
    password: true,
    prompt: "Paste the key you were issued. Leave empty to sign out of this environment.",
    ignoreFocusOut: true
  });
  if (value === undefined) {
    return;
  }
  await secrets.setToken(id, value);
  if (!value.trim()) {
    if (activeProfile() === id) {
      await mcp.unregister();
    }
    vscode.window.showInformationMessage(`${PRODUCT_NAME}: signed out of ${profileLabel(id)}.`);
    return;
  }
  vscode.window.showInformationMessage(`${PRODUCT_NAME}: signed in to ${profileLabel(id)}.`);
  const check = await vscode.window.showInformationMessage(
    "Check the connection now? This also enables agent tools if the CLI is installed.",
    "Check connection"
  );
  if (check) {
    await runHealth(secrets, mcp);
  }
}

async function setAppPassword(secrets: SecretStore): Promise<void> {
  const id = await pickProfile("Which environment should store the Control Expert application password?");
  if (!id) {
    return;
  }
  const value = await vscode.window.showInputBox({
    title: `Application password (${profileLabel(id)})`,
    password: true,
    prompt: "Optional. Required for many protected / M580 archives. Leave empty to clear.",
    ignoreFocusOut: true
  });
  if (value === undefined) {
    return;
  }
  await secrets.setAppPassword(id, value);
  vscode.window.showInformationMessage(
    value
      ? `Application password saved for ${profileLabel(id)}.`
      : `Application password cleared for ${profileLabel(id)}.`
  );
}

async function pickProfile(placeHolder: string): Promise<ProfileId | undefined> {
  const current = activeProfile();
  const pick = await vscode.window.showQuickPick(
    [
      {
        label: "Online",
        description: current === "hosted" ? "active" : undefined,
        id: "hosted" as ProfileId
      },
      {
        label: "Local",
        description: current === "onPrem" ? "active" : undefined,
        id: "onPrem" as ProfileId
      }
    ],
    { placeHolder }
  );
  return pick?.id;
}

async function runHealth(secrets: SecretStore, mcp: McpRegistration): Promise<void> {
  showLog();
  try {
    const client = await makeClient(secrets);
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `${PRODUCT_NAME}: checking connection…` },
      async () => {
        await client.healthz();
        const [who, ver, profile] = await Promise.all([
          client.whoami(),
          client.version(),
          client.profile()
        ]);
        const env = profileLabel(activeProfile());
        const target = plcAddress(activeProfile())
          ? `PLC ${plcAddress(activeProfile())}`
          : activeProfile() === "hosted"
            ? "Control Expert simulator"
            : "plant PLC (set IP in Settings)";
        const lines = [
          `${env}  ${client.baseUrl}`,
          `Control Expert · ${target}`,
          `Signed in  scopes: ${(who.scopes ?? []).join(", ") || "—"}`
        ];
        logLine("info", lines.join(" | "));
        if (ver.version) {
          logLine("info", `service ${ver.version}`);
        }
        if (profile.toolchain) {
          logLine("info", `toolchain ${profile.toolchain}`);
        }
        await vscode.window.showInformationMessage(lines.join("  ·  "));
      }
    );
    try {
      await mcp.registerAfterHealth();
    } catch (mcpErr) {
      showError(mcpErr);
    }
  } catch (err) {
    showError(err);
  }
}

async function convertZefToStu(secrets: SecretStore, uri?: vscode.Uri): Promise<void> {
  showLog();
  const file = await pickProject(uri, "archive");
  if (!file) {
    return;
  }
  try {
    const client = await makeClient(secrets);
    const id = activeProfile();
    const appPassword = await secrets.getAppPassword(id);
    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: `${PRODUCT_NAME}: converting to .stu…`,
        cancellable: false
      },
      async () => {
        const upload = await client.uploadProject(file, path.basename(file));
        const { jobId, result } = await client.exportStu(upload.projectId, appPassword);
        if (!result.success) {
          await downloadBuildErrors(client, "job", jobId, result.artifacts ?? [], file);
          throw new GatewayError(result.message || "Export failed.", undefined, result.exitCode);
        }
        const destDir = artifactFolder(file);
        for (const name of result.artifacts ?? []) {
          await client.downloadJobArtifact(jobId, name, path.join(destDir, name));
        }
        vscode.window.showInformationMessage(`Saved .stu under ${destDir}`);
      }
    );
  } catch (err) {
    showError(err);
  }
}

async function deploy(secrets: SecretStore, uri?: vscode.Uri): Promise<void> {
  showLog();
  const file = await pickProject(uri, "any");
  if (!file) {
    return;
  }
  try {
    const client = await makeClient(secrets);
    const id = activeProfile();
    const create = await buildSessionRequest(id, secrets);
    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: create.simulator
          ? `${PRODUCT_NAME}: deploying to simulator…`
          : `${PRODUCT_NAME}: deploying to ${create.targetAddress}…`,
        cancellable: false
      },
      async () => {
        const upload = await client.uploadProject(file, path.basename(file));
        create.projectId = upload.projectId;
        const { sessionId, result, artifacts } = await client.deploySession(create);
        const destDir = artifactFolder(file);
        if (!result.success) {
          await downloadNamed(
            (n, dest) => client.downloadSessionArtifact(sessionId, n, dest),
            artifacts,
            destDir,
            true
          );
          throw new GatewayError(result.message || "Deploy failed.", undefined, result.exitCode);
        }
        await downloadNamed(
          (n, dest) => client.downloadSessionArtifact(sessionId, n, dest),
          artifacts,
          destDir,
          false
        );
        vscode.window.showInformationMessage(
          create.simulator
            ? "Deploy to simulator finished."
            : `Deploy to ${create.targetAddress} finished.`
        );
      }
    );
  } catch (err) {
    showError(err);
  }
}

async function buildSessionRequest(id: ProfileId, secrets: SecretStore): Promise<CreateSessionRequest> {
  const addr = plcAddress(id);
  const simulator = id === "hosted" ? !addr : false;
  if (!simulator && !addr) {
    throw new GatewayError(
      id === "onPrem"
        ? "Set the Local PLC IP in Settings, or switch to Online for the simulator."
        : "Set an Online PLC IP, or leave it empty to deploy to the simulator."
    );
  }
  const appPassword = await secrets.getAppPassword(id);
  return {
    projectId: "",
    simulator,
    targetAddress: simulator ? undefined : addr,
    port: plcPort(id),
    driver: "TCPIP",
    run: runAfterDeploy(),
    force: forceDeploy(),
    returnStu: true,
    saveSta: false,
    buildBeforeDeploy: true,
    appPassword: appPassword || undefined,
    restartSimulator: simulator
  };
}

async function pickProject(
  uri: vscode.Uri | undefined,
  kind: "archive" | "any"
): Promise<string | undefined> {
  if (uri?.fsPath && fs.existsSync(uri.fsPath)) {
    if (kind === "archive" && !isArchiveFile(uri.fsPath)) {
      vscode.window.showErrorMessage("Convert expects a .zef, .xef, or .sta archive.");
      return undefined;
    }
    if (kind === "any" && !isProjectFile(uri.fsPath)) {
      vscode.window.showErrorMessage("Deploy expects a .zef, .xef, .stu, or .sta file.");
      return undefined;
    }
    return uri.fsPath;
  }
  const filters: { [name: string]: string[] } =
    kind === "archive"
      ? { "Control Expert archive": ["zef", "xef", "sta"] }
      : { "Control Expert project": ["zef", "xef", "stu", "sta"] };
  const picked = await vscode.window.showOpenDialog({
    canSelectMany: false,
    filters,
    title: kind === "archive" ? "Select a .zef to convert" : "Select a project to deploy"
  });
  const file = picked?.[0]?.fsPath;
  return file;
}

async function makeClient(secrets: SecretStore): Promise<FezdClient> {
  const id = activeProfile();
  const url = gatewayUrl(id);
  if (!url) {
    throw new GatewayError(
      `Set the ${profileLabel(id)} service URL, or run ${PRODUCT_NAME}: Sign in.`
    );
  }
  if (!/^https?:\/\//i.test(url)) {
    throw new GatewayError("Service URL must start with https:// (or http:// for lab only).");
  }
  const token = (await secrets.getToken(id))?.trim() ?? "";
  if (!token) {
    throw new GatewayError(`No API key for ${profileLabel(id)}. Run ${PRODUCT_NAME}: Sign in.`);
  }
  return new FezdClient(url, token, !allowInsecureTls());
}

function artifactFolder(projectFile: string): string {
  const folders = vscode.workspace.workspaceFolders;
  const root = folders?.[0]?.uri.fsPath ?? path.dirname(projectFile);
  const dir = path.join(root, artifactDirName());
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

async function downloadBuildErrors(
  client: FezdClient,
  kind: "job" | "session",
  id: string,
  artifacts: string[],
  projectFile: string
): Promise<void> {
  const destDir = artifactFolder(projectFile);
  for (const name of artifacts) {
    if (name.toLowerCase() !== "build-errors.txt") {
      continue;
    }
    try {
      if (kind === "job") {
        await client.downloadJobArtifact(id, name, path.join(destDir, name));
      } else {
        await client.downloadSessionArtifact(id, name, path.join(destDir, name));
      }
    } catch (err) {
      logLine("warn", `Could not download ${name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

async function downloadNamed(
  fetch: (name: string, dest: string) => Promise<void>,
  artifacts: string[],
  destDir: string,
  errorsOnly: boolean
): Promise<void> {
  for (const name of artifacts) {
    if (errorsOnly && name.toLowerCase() !== "build-errors.txt") {
      continue;
    }
    try {
      await fetch(name, path.join(destDir, name));
    } catch (err) {
      logLine("warn", `Could not download ${name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

function showError(err: unknown): void {
  const msg = err instanceof Error ? err.message : String(err);
  logLine("error", msg);
  showLog();
  vscode.window.showErrorMessage(`${PRODUCT_NAME}: ${msg}`);
}
