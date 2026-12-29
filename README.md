# TankMech Assets Editor

An external **tool-mod** for TankMech: an in-game constructor for tanks and units that captures 2D frames for the renderer. It is loaded by the game as a mod, not bundled into the core download.

> Status: multi-unit project + 2D painter slice. The mod loads in the sandbox, authors a project containing up to 60 units (each with its own selectable 16×16 / 32×32 / 64×64 RGBA pixel frame, unit type, reused archetype, and placement), supports Save/Open `.tmproject.json` project files (including legacy v1 `cells` files), provides Paint/Erase/Fill/Line/Rect/Pick tools with color palette, swatches, undo/redo, Clear, and PNG import, previews the selected unit with the game's sprite placement, and exports a versioned multi-unit content package the game loads and draws. It can also download the selected unit's painted 2D frame as a standalone `.tmframes` file. Multi-frame/mech animation, 3D meshing and custom outposts are later slices.

## What it makes

A multi-unit project (up to 60 units per export), where each unit has:

- **A 2D frame** painted on a selectable `16×16`, `32×32`, or `64×64` pixel grid (per unit), exported as a transparent PNG. This is the exact image the game renders. Grayscale tones work naturally with team-paint tinting.
- **2D painter tools**: Paint (pencil), Erase, Fill (iterative 4-connected flood fill), Line (Bresenham with live preview), Rect (outline, or hold `Shift` for filled), Pick (eyedropper), per-unit Undo/Redo (`Ctrl+Z` / `Ctrl+Y` / `Ctrl+Shift+Z`), Clear, and Import PNG (nearest-neighbor fit to the unit's grid size, alpha ≥ 128).
- **A preserved 3D source**: the painted pixels are also written as a voxel model, so the 3D origin is kept even though the game draws the 2D frame.
- **A unit type** (`infantry`, `tank`, `turret`, `building`, `guardian`, `misc`) for organizing units in the project. Selecting `infantry`, `tank`, or `turret` pre-selects the matching archetype unless the user has manually chosen a custom archetype.
- **A unit** that reuses an existing archetype's stats (`scout`, `infantry`, `tank`, `artillery`, `turret`). The editor changes how a kind looks, not how it plays; new stats and new weapon kinds stay code (a later milestone).

## Content package format (schemaVersion 1)

The export is a `content` mod. The envelope is `mod.json` (its `id` is the slugified project name and `content.units` lists all unit ids); the body has four files per unit:

```text
content/models/<id>.json   { schemaVersion, id, parts: [{ kind: "voxels", cells: [{x,y,z}] }] }
content/assets/<id>.json   { schemaVersion, key, kind: "image", file, displayWidth, angleOffset, model? }
content/units/<id>.json    { schemaVersion, id, name, type, base: <archetype>, asset: <key> }
assets/<id>.png            the 2D frame (a data URL in the package's file map)
```

`displayWidth` is the on-screen width in world units; `angleOffset` (radians) turns art whose default facing is not +x. The host re-validates the whole package (`src/content/package.ts` in the core repo) before storing it, so a malformed package is rejected with the failing field named. The game resolves the package at load and draws the unit's frame through its normal sprite path, falling back to the gray placeholder if the art is missing.

## Tagging

TankMech only scans an approved catalog and requires each mod repository to carry the **`tankmech-mod`** GitHub topic. Add it under the repo's **About** settings (the gear next to "About"). A repo without the topic is listed but not installable.

For stable installs, also push a version tag (e.g. `v0.1.0`); TankMech can pin an exact version through jsDelivr (`…@v0.1.0/…`).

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

The editor runs in a sandboxed `<iframe sandbox="allow-scripts allow-downloads">` with an opaque origin, so it cannot touch the host page. Its only host link is a `postMessage` protocol (see `src/mod/protocol.ts` in the core repo); `.tmproject.json` and `.tmframes` files are downloaded directly from the sandbox:

- Host → tool: `hello` (protocol version, game version, capabilities).
- Tool → host: `ready`, `log`, and `export` (a finished content package: a `mod.json` value plus the file contents).

The host validates every message and only accepts them from the mounted iframe. A tool never gets ambient authority; each capability is granted explicitly. The `export` files map carries the JSON definitions as objects and the PNG as a `data:image/...` URL; the host validates the package body and stores it as an installed content mod.

## Developing

The page is plain HTML/CSS/JS with no build step, so it can be opened directly in a browser for layout work. The handshake and export only do something when the page is hosted by the game (or a stub that speaks the same protocol). Serve the folder over HTTP for realistic relative paths:

```text
npx serve .
```

Then point the game's Mods screen at this repository, or load `index.html` as the tool `entry`.

Run the unit tests with:

```text
node --test tm-frames.test.js project.test.js painter.test.js
```

## Layout

```text
mod.json           Manifest the game reads to install and launch the tool
index.html         The tool UI (header, project/unit/color/tool sidebar, grid + preview canvases)
project.js         Pure project/unit data model, validation, resize, serialization, package builder
painter.js         2D pixel ops (line, rect, floodFill, history), grid canvas drawing, and pointer tools
preview.js         Placement preview canvas (transparent offscreen sprite) and PNG export helpers
editor.js          Handshake, DOM wiring, unit list, Save/Open project, PNG import, package/.tmframes export
tm-frames.js       Bounded `.tmframes` container writer
tm-frames.test.js  Node tests for the container writer
project.test.js    Node tests for project model, resize, legacy compat, serialization, and package builder
painter.test.js    Node tests for line, rect, floodFill, and undo/redo history
```

## License

Unlicensed for now; TankMech's project license decision is still open. Do not copy AirMech art or assets.
