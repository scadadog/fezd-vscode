# SCADADOG

PLC utilities for EcoStruxure Control Expert. Convert **`.zef` → `.stu`**, then
deploy to the Control Expert simulator (**Online**) or a plant PLC (**Local**).

This does **not** replace Control Expert.

## Install

**VS Code:** install **SCADADOG** from the [Marketplace](https://marketplace.visualstudio.com/items?itemName=scadadog.scadadog-fezd).

**Cursor / Windsurf:** download `scadadog-fezd-*.vsix` from
[GitHub Releases](https://github.com/scadadog/fezd-vscode/releases) → Command
Palette → **Extensions: Install from VSIX**. Sideloaded copies do not auto-update.

```bash
cd fezd-vscode
npm install
npm run package
```

## First-time setup

1. **SCADADOG: Switch online / local** — Online is hosted Control Expert
   (simulator unless you set a PLC IP). Local is a plant PLC.
2. **SCADADOG: Request API key** — the editor does not mint keys. Copy a
   request (or open `requestAccessUrl` if you set one).
3. **SCADADOG: Sign in** — paste the key. It is stored in secret storage, not
   `settings.json`.
4. **SCADADOG: Check connection** — confirms the service and enables agent
   tools if the SCADADOG CLI is on PATH.
5. Optional: application password for protected / M580 archives.
6. Local self-signed TLS: trust the service CA, or enable `allowInsecureTls`.

The status bar shows **SCADADOG: Online** or **SCADADOG: Local**.

## Commands

| Command | What it does |
|---|---|
| **Sign in** | Choose Online/Local, set the service URL if needed, paste a key |
| **Request API key** | Copy a request (or open your request page) |
| **Check connection** | Verify the service; register agent tools |
| **Convert ZEF to STU** | Upload archive → download `.stu` into `artifacts/` |
| **Deploy** | Online defaults to the simulator; Local uses the PLC IP |

Explorer context menus appear on `.zef` / `.xef` / `.stu` / `.sta`.

## Agent tools

After a successful **Check connection**, the extension registers the SCADADOG
CLI as a stdio MCP server (connection file in extension storage). Install the
CLI from [GitHub Releases](https://github.com/scadadog/fezd-client/releases)
or set `fezd.clientPath`.

Deploy / tag-write tools stay off unless `fezd.mcp.allowControl` is enabled.
Signing out unregisters agent tools.

## Environments

| | Service URL | Default target |
|---|---|---|
| **Online** | `fezd.hosted.url` | Simulator unless `fezd.hosted.plcAddress` is set |
| **Local** | `fezd.onPrem.url` | `fezd.onPrem.plcAddress` (required) |
