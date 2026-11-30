# TankMech Assets Editor

An external **tool-mod** for TankMech: an in-game constructor for 3D tanks and units that captures 2D frames for the renderer. It is loaded by the game as a mod, not bundled into the core download.

> Status: scaffold (P0). The mod loads in the sandbox and can export a content package; the 3D viewport, model format and picture capture are the next slices (the core `creator-system` milestones M11.x).

## How it is installed

1. Run TankMech and open **Mods** on the title screen.
2. Choose **Install from GitHub** and enter this repository as `owner/name` (or a `github.com` URL).
3. The game fetches `mod.json` through jsDelivr, validates it, and lists the mod. For a tool mod, **Open** runs it in a sandbox.

The manifest (`mod.json`) is the contract:

| Field | Meaning |
|---|---|
| `schemaVersion` | Manifest schema this build understands (currently `1`). |
| `id` | Stable kebab-case id, unique across installed mods. |
| `kind` | `tool` for this editor; `content` for a data-only mod. |
| `entry` | The tool page the host loads in the sandbox (`index.html`). |

## How it talks to the game

The editor runs in a sandboxed `<iframe sandbox="allow-scripts">` with an opaque origin, so it cannot touch the host page. Its only link is a `postMessage` protocol (see `src/mod/protocol.ts` in the core repo):

- Host → tool: `hello` (protocol version, game version, capabilities).
- Tool → host: `ready`, `log`, and `export` (a finished content package: a `mod.json` value plus file contents).

The host validates every message and only accepts them from the mounted iframe. A tool never gets ambient authority; each capability is granted explicitly.

## Developing

The page is plain HTML/CSS/JS with no build step, so it can be opened directly in a browser for layout work. The handshake and export only do something when the page is hosted by the game (or a stub that speaks the same protocol). Serve the folder over HTTP for realistic relative paths:

```text
npx serve .
```

Then point the game's Mods screen at this repository, or load `index.html` as the tool `entry`.

## Layout

```text
mod.json     Manifest the game reads to install and launch the tool
index.html   The tool UI (header, palette, grid canvas)
editor.js    Handshake, grid editor and package export
```

## License

Unlicensed for now; TankMech's project license decision is still open. Do not copy AirMech art or assets.