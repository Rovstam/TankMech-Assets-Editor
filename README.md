# TankMech Assets Editor

An external **tool-mod** for TankMech: an in-game constructor for tanks and units that captures 2D frames for the renderer. It is loaded by the game as a mod, not bundled into the core download.

> Status: multi-unit project + 2D painter + animation loops + 3D viewport / `.glb` import + capture pipeline slice. The mod loads in the sandbox, authors a project containing up to 60 units (each with its own selectable 16×16 / 32×32 / 64×64 / 128×128 RGBA pixel frame, optional `idle` and `move` animation clips, unit type, reused archetype, placement, and optional embedded `.glb` source + camera/pivot view), supports Save/Open `.tmproject.json` project files (including legacy v1 `cells` and single-frame files), provides Paint/Erase/Fill/Line/Rect/Pick tools with color palette, swatches, undo/redo, Clear, PNG import, onion skin, and live animation playback, includes a Three.js 3D viewport with `.glb` import, budget meter, voxel preview, live 3D team-tint preview, supersampled capture with alpha cutoff, automatic grayscale body + untinted trim material split, and clip frame capture, previews the selected unit with the game's sprite placement, and exports a versioned multi-unit content package (native-size PNGs, max 8 MiB / 256 files) the game loads and draws. It can also download the selected frame as a standalone `.tmframes` file. Custom outposts are later slices.

## What it makes

A multi-unit project (up to 60 units per export), where each unit has:

- **A 2D frame** painted on a selectable `16×16`, `32×32`, `64×64`, or `128×128` pixel grid (per unit), exported as a transparent native-size PNG (with exported voxel models downsampled to `0..63` for 128×128 units). This is the exact image the game renders. Each unit chooses a **Paint mode**: `team` (grayscale tinted at draw time by the team's color) or `fixed` (untinted).
- **Optional untinted trim layer**: switch between **Body** and **Trim (untinted)** to paint glass, glows, or decals that keep their authored color over the team-tinted body. While editing Body, trim shows on top; while editing Trim, body shows dimmed underneath for alignment.
- **Team paint preview & saturation warning**: preview the unit under any TankMech team palette color (plus Raw and Custom) using Phaser's `MULTIPLY` tint formula. If a `team`-painted body contains more than 10% saturated pixels, a non-blocking amber warning appears.
- **2D painter tools**: Paint (pencil), Erase, Fill (iterative 4-connected flood fill), Line (Bresenham with live preview), Rect (outline, or hold `Shift` for filled), Pick (eyedropper), per-unit Undo/Redo (`Ctrl+Z` / `Ctrl+Y` / `Ctrl+Shift+Z`), Clear, and Import PNG (nearest-neighbor fit to the unit's grid size, alpha ≥ 128).
- **Optional animation loops (`idle` & `move`)**: use the animation strip below the canvases to add (`+ Frame`), duplicate (`Dup` — duplicates Idle frame 1 when Move is empty), or delete (`Del`) frames (up to 24 frames per clip, `1..30` FPS), toggle **Onion** skin to view the previous frame faintly underneath the active frame, and click **Play / Pause** to preview the active clip live on the right canvas. Idle frame 1 remains the unit's base sprite.
- **3D viewport & `.glb` import**: switch to the **3D View / .glb** tab to inspect the current unit's 2D pixels as 3D voxels or import any `.glb` model with **Top-down** (orthographic), **3/4 Ortho**, and **Free Orbit** (perspective) camera presets. Per-unit `.glb` source bytes and camera/pivot/capture settings (`cameraPreset`, `cameraPos`, `cameraTarget`, `cameraZoom`, `modelYawDeg`, `modelOffset`, `modelScale`, `clipIndex`, `clipScrub`, `captureFrames`, `supersample`, `alphaThreshold`, `teamSplitMode`) persist in `.tmproject.json`. Imported `.glb` files are centered/scaled to fit a 2-unit box on the ground and evaluated by the **Budget Meter** against TankMech's import caps (max **8,000 triangles**, max **1 texture**, max **256×256**, max **4 animation clips** / **24 frames per clip**, **0 skins**, **0 morph targets**, and no `KHR_draco_mesh_compression`, `EXT_meshopt_compression`, or `KHR_texture_basisu` compression extensions or unsupported `extensionsRequired`). Over-budget models still load so you can inspect every violation.
- **Take picture for 2D / clip capture & team-mask split**: configure **Supersampling** (`1×`, `2×`, `4×`), **Alpha cutoff** (`1..255`), **Target clip** (`Idle` / `Move`), and **Team mask / split** (`Direct colors`, `Grayscale body (team paint)`, or `Auto split Body + Trim` using prefix/keyword/material-property classification with Z-buffer holdout so occluded trim stays hidden). Toggle **Preview team tint in 3D** to preview the sidebar's team color directly on the `.glb` (automatically disabled during capture so preview tints never bake into sprites). Click **Take picture for 2D** to render a transparent snapshot into the active unit's current clip frame (undoable), or **Capture clip to 2D** to sample evenly spaced frames (`1..24`) directly into the active clip (capturing static trim from frame 1 when split mode is `Auto split Body + Trim`).
- **A preserved 3D source**: the painted pixels are also written as a voxel model, so the 3D origin is kept even though the game draws the 2D frame.
- **A unit type** (`infantry`, `tank`, `turret`, `building`, `guardian`, `misc`) for organizing units in the project. Selecting `infantry`, `tank`, or `turret` pre-selects the matching archetype unless the user has manually chosen a custom archetype.
- **A unit** that reuses an existing archetype's stats (`scout`, `infantry`, `tank`, `artillery`, `turret`). The editor changes how a kind looks, not how it plays; new stats and new weapon kinds stay code (a later milestone).

## Content package format (schemaVersion 1)

The export is a `content` mod. The envelope is `mod.json` (its `id` is the slugified project name and `content.units` lists all unit ids); the body has four files per unit:

```text
content/models/<id>.json      { schemaVersion, id, parts: [{ kind: "voxels", cells: [{x,y,z}] }] }
content/assets/<id>.json      { schemaVersion, key, kind: "image", file, displayWidth, angleOffset, model?, paint, trim?, animations? }
content/units/<id>.json       { schemaVersion, id, name, type, base: <archetype>, asset: <key> }
assets/<id>.png               the 2D body frame (a data URL in the package's file map)
content/assets/<id>-trim.json optional untinted trim asset (paint: "fixed") when the trim layer has pixels
assets/<id>-trim.png          optional untinted 2D trim frame (data URL)
assets/<id>-<clip>-<i>.png    optional animation frame PNGs (data URLs) for idle (>1 frame) and/or move (>0 frames)
```

When a unit has animation frames (`idle.frames.length > 1` or `move.frames.length > 0`), `content/assets/<id>.json` includes an `animations` map containing `{ frames: ["assets/<id>-<clip>-0.png", ...], fps }` for each active clip (`idle` when >1 frame, `move` when >0 frames). Single-frame units omit `animations`. Total exported files across the package must not exceed 256, and total exported package size must not exceed 8 MiB.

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
node --test tm-frames.test.js project.test.js painter.test.js glb-budget.test.js capture.test.js
```

## Layout

```text
mod.json           Manifest the game reads to install and launch the tool
index.html         The tool UI (header, project/unit/color/tool sidebar, 2D + 3D tabs)
project.js         Pure project/unit data model, validation, resize, serialization, package builder
painter.js         2D pixel ops (line, rect, floodFill, history), grid canvas drawing, and pointer tools
preview.js         Placement preview canvas (transparent offscreen sprite) and native-size PNG export helpers
capture.js         Pure SSAA RGBA downsampling, Rec.709 grayscale conversion, and material-role classification
capture.test.js    Node tests for downsampling, grayscale, and material-role classification
glb-budget.js      Pure `.glb` v2 header parser and budget evaluator (no DOM / Three.js dependency)
glb-budget.test.js Node tests for `.glb` header parsing and budget cap checks
viewport3d.js      Three.js 3D viewport, voxel preview, `.glb` loader, team-tint preview, holdout split capture
editor.js          Handshake, DOM wiring, unit list, Save/Open project, PNG/.glb import, package/.tmframes export
vendor/three/      Vendored Three.js 0.187.0 (MIT, see `vendor/three/LICENSE`)
tm-frames.js       Bounded `.tmframes` container writer
tm-frames.test.js  Node tests for the container writer
project.test.js    Node tests for project model, resize, legacy compat, serialization, and package builder
painter.test.js    Node tests for line, rect, floodFill, and undo/redo history
```

## License

Unlicensed for now; TankMech's project license decision is still open. Do not copy AirMech art or assets. Vendored Three.js 0.187.0 under `vendor/three/` is licensed under the MIT License (`vendor/three/LICENSE`).
