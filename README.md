# Fynix Studio

Fynix Studio is a desktop 3D studio where a person and an AI agent edit the **same** scene. A click on the gizmo and a tool call are the same kind of event: a named command, a JSON argument object, and an undo step.

Version 0.7.21 makes A select all, removes the Box Select tool, drops the native Alt menu on Windows and Linux, adds reference images, and selects every visible part inside a marquee, including back faces. It still fixes marquee selection, restores Shift-click, and adds draw axes, extrude scale, mouse rotate, and Go to Origin. It still remembers the window size and position, warns before closing an unsaved scene, installs updates silently, and publishes installer files whose names match latest.yml. It still keeps update checks silent until an update is actually available, hides the rotation-point marker unless Rotate is active, rounds bevels outward, and lets you reopen a recorded edit by selecting its geometry. It still uses the rounded Fynix Studio app icon for the desktop window, installer, and favicon. It still packages the desktop app with electron-builder, checks GitHub Releases for updates, and can install a downloaded build from Preferences or the update banner. It still condenses the Edit mode toolbar into icon buttons with name and shortcut tooltips. It still keeps Edit mode operations editable from the Inspector, with a per-object edit stack that can be retuned, toggled, removed, or baked. It still adds Edit mode modeling tools on the toolbar: bevel, chamfer, loop cut, inset, knife, subdivide, merge, dissolve, bridge, and flip normals. It still puts the Constraint tool on screen in every mode, cleans the Scene list and Inspector, and adds a Material tab with per-face color, image textures, and PBR maps. It still lines grid snap up with the visible grid and lets you set the square size, adds a distance constraint, and scales from the mouse with X Y Z axis locks. A transform that folds a face splits it along the crease, the same way a delete does. It still picks edges from either side and grid-snaps the first draw point together with axis locks. It still keeps a single grid in Draw mode, sits new shapes on the floor, deletes only the selected vertex, edge, or face, and moves every selected component together. It still highlights a vertex in the same blue as an edge, draws a circle with two clicks, and shows a dotted alignment line only while you are lining a point up. It still keeps rendered surfaces smooth: double-sided drawing no longer stripes the shadow map. It still keeps the face highlight flush on the surface and renders every face from both sides. Extruding a drawn sheet builds outward caps and walls whichever way it is pulled. It still imprints a closed shape on a face as a real split: the inner region is its own face, and the surrounding face keeps a hole, so Face mode can select either one. It still shows a live preview while a shape is being drawn, puts the ground grid back when Draw mode ends, and uses a File / Edit / View / Add / Tools / Help menu. It still keeps committed drawings visible while you stay in Draw mode. The viewport switches among Wireframe, Solid, and Rendered (Z). Fill is F, framing the selection is Home, and Preferences (Ctrl/Cmd+,) rebinds every shortcut. It still keeps Draw mode inside the same perspective workspace. Click a mesh face, or enter Draw with a face already selected, and that face becomes the plane. A closed shape drawn inside the face cuts a hole and leaves the inner region as its own face, so extruding it inward pockets the solid. Open sheets render from both sides. Choosing a plane turns the camera to face it; pan and zoom stay available, and orbiting leaves Draw for the previous mode without jumping the camera back. Straight strokes snap to the plane axes, tracking guides run from points you hover, and Fill closes an edge or a loop. The stage still starts empty.

## Run it

```bash
npm install
npm run dev
```

Open [http://127.0.0.1:4730](http://127.0.0.1:4730). The stage starts blank. Load Robot, Cottage, or Workshop from the outliner or the Examples menu when you want a starter scene.

Desktop window (starts the same dev server, then Electron):

```bash
npm run desktop
```

Other checks:

```bash
npm test
npm run build
```

## Building & Auto-Updates

Build an unpacked desktop app, or a platform installer, after `npm install`:

```bash
npm run dist:dir
npm run dist
npm run dist:win
```

`dist:dir` writes a fast unpacked build to `release/`. `dist:win` writes the Windows NSIS installer as `Fynix-Studio-Setup-<version>.exe`. Pushing a `vX.Y.Z` tag runs `.github/workflows/release.yml`, which builds the Windows installer and publishes a GitHub Release. Installed builds check that release feed a few seconds after launch, and Help → Check for Updates… does the same on demand. Restart to Update installs silently and relaunches the app. A downloaded update also installs the next time Fynix Studio quits.

If this repository is private, public auto-updates need either a public repo or `publish.repo` pointed at a separate public releases-only repository. GitHub Releases on a private repo are not readable by installed copies without a token.

## What you can do

- Add boxes, spheres, cylinders, cones, pyramids, tori, and planes from the Add menu. A new shape sits on the floor under the view. Dimensions stay parametric. An explicit position is left where you put it.
- Move, rotate, and scale with the gizmo (`T` `R` `S`), world or local axes, and optional grid snap.
- Select a face and press `E` to extrude. Move the mouse along the face normal, then click or press Enter. Escape or right-click cancels. `executeCommand('extrude_face', { id, faceIndex, distance })` still applies that distance immediately.
- Press `D` for Draw mode. The scene and lighting stay put. Pick XY, YZ, XZ, or click a face and the camera eases until it looks straight at that plane. Only that plane's grid is shown; the ground grid returns when you leave Draw. If the plane is the ground itself, the ground grid is not drawn a second time. Pan with Shift+middle-drag and zoom with the wheel. Middle-drag orbits and leaves Draw mode, returning to Object or Edit and keeping the view where the orbit started. Hold Alt to suspend snapping. Straight lines, polygons, and rectangles snap within about 5° of the plane’s horizontal and vertical. A circle is two clicks, center then a point on the edge. A dotted guide appears only while the cursor lines up with a point or an axis, including the crossing of a horizontal and a vertical alignment, and it disappears when you click.
- Fill, in the Draw tools and beside Extrude, turns two vertices into an edge (splitting a face when both sit on it) or a vertex set or edge loop into a face. `executeCommand('fill', { id, vertices })` does the same. Fill is `F`.
- Orbit the view, jump to perspective / top / front / right, and frame the selection with Home. Wire, Solid, and Render switch the viewport; Solid still draws object edges.
- Rename, hide, lock, parent, group, duplicate, and delete from the outliner.
- Edit PBR materials and read world bounds in the inspector.
- Undo and redo. Dragging the gizmo commits one step when you release it.
- Load the Robot, Cottage, or Workshop example.
- Import and export a `.json` scene, or export OBJ, STL, glTF, and ASCII FBX.
- Type a phrase in AI Studio: “create a table”, “make a circle of 8 pillars”, “stack a red sphere on top of cube_1”, “color selected gold”.
- Paste a command or a batch. Ask a model once you add an OpenAI-compatible key in the Bridge tab (stored only in this browser).

## One command bus

Every mutation goes through `executeCommand(name, args)`.

```js
window.aiModeler.getSceneSummary()
window.fynixStudio.getToolsSchema()
window.aiModeler.executeCommand('create_primitive', { type: 'box', name: 'Crate' })
window.aiModeler.executeBatch([
  { name: 'create_primitive', args: { type: 'sphere' } },
  { name: 'stack_on', args: { id: '$last', targetId: 'cube_1' } },
])
window.aiModeler.undo()
window.aiModeler.redo()
```

`window.fynixStudio` is the same object as `window.aiModeler`.

With the app open, the same calls are available over HTTP on the dev server:

```bash
curl http://127.0.0.1:4730/api/ai/scene
curl http://127.0.0.1:4730/api/ai/tools
curl -X POST http://127.0.0.1:4730/api/ai/command \
  -H 'content-type: application/json' \
  -d '{"name":"create_primitive","args":{"type":"sphere","material":{"preset":"gold"}}}'
```

There is also a WebSocket at `ws://127.0.0.1:4730/ai-bridge`. The page connects as the host. Agents can post commands on the socket or over HTTP; the host applies them and answers. Packaged Electron serves that bridge on `127.0.0.1:4731`.

The scene summary is the document an agent should read: ids, names, parents, local and world transforms, bounds, materials, and short spatial notes such as “sphere_1 sits on cube_1”. It does not include vertex buffers. Length is meters, rotation is degrees, Y is up, and +Z faces the default camera.

`$last` in a batch means the id returned by the previous command. `$selection` means the current selection.

## Layout

`src/core` is the kernel (commands, history, bounds, presets, exporters) and does not import React. `src/components` is the studio. `server/aiBridge.js` is the local HTTP and WebSocket bridge. `electron/` is the desktop shell.
