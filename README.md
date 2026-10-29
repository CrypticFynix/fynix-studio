# Fynix Studio

Fynix Studio is a desktop 3D studio where a person and an AI agent edit the **same** scene. A click on the gizmo and a tool call are the same kind of event: a named command, a JSON argument object, and an undo step.

Version 0.7.0 draws on axis planes and object faces, centers new shapes on the camera focus, and keeps the corner axes in continuous sync with the view. The stage still starts empty.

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

## What you can do

- Add boxes, spheres, cylinders, cones, pyramids, tori, and planes from the Add menu. Dimensions stay parametric.
- Move, rotate, and scale with the gizmo (`T` `R` `S`), world or local axes, and optional grid snap.
- Select a face and press `E` to extrude. Move the mouse along the face normal, then click or press Enter. Escape or right-click cancels. `executeCommand('extrude_face', { id, faceIndex, distance })` still applies that distance immediately.
- Press `D` for Draw mode. Pick XY, YZ, XZ, or click a face, then draw lines, rectangles, circles, arcs, and polygons. Closed sketches become faces you can extrude. Drawing on a face splits that face.
- Orbit the view, jump to perspective / top / front / right, and frame the selection with `F`.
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
