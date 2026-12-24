# Changelog

Notable changes to the **SCADADOG** editor extension (VS Code / Cursor / Windsurf).

## [Unreleased]

### Added

- Light/dark SCADADOG marks (`media/icon-light.png`, `media/icon-dark.png`) and
  a Marketplace icon.
- **Sign in** / **Request API key** walkthrough: Online vs Local, paste a key
  into secret storage, optional request-page URL.
- Agent tools via the SCADADOG CLI after **Check connection** (`fezd.clientPath`,
  `fezd.mcp.allowControl`). Signing out unregisters them.

### Changed

- User-facing name is **SCADADOG**. Commands talk about Control Expert, Online,
  and Local — not internal service names.

## [0.1.2]

### Changed

- Marketplace display name is **SCADADOG FEZD** (`FEZD` is already taken).

## [0.1.1]

### Changed

- Marketplace extension id is `scadadog-fezd`.

## [0.1.0]

### Added

- Off-prem / on-prem gateway profiles (URL in settings, API key in Secret Storage).
- **FEZD: Health** — profile, version, token scopes.
- **FEZD: Convert ZEF to STU** — `POST /api/v1/export`.
- **FEZD: Deploy (active profile)** — simulator (hosted) or PLC IP (on-prem).
- Explorer context menus on `.zef` / `.xef` / `.stu` / `.sta`.
