# MiniCraft 808

A browser voxel sandbox (think tiny Minecraft) with a **built-in TR-808 step
sequencer** — mine and build blocks, then lay down a beat without leaving the world.
Built with Three.js and the Web Audio API, no build step.

## Features

- **Voxel world** — walk, jump, mine, and place blocks in a procedurally built world.
- **TR-808 sequencer** — a step grid for the classic 808 kit; program a groove while you play.
- **Save/Load** — press **M** for the pause menu (Resume / Save Game / Save & Exit).
  Full state (world, player position, hotbar, and your beats) persists to `localStorage`
  under the key `mc808_save` and auto-loads on startup.

## Run it

The game must be served over **HTTP**, not opened as a `file://` — browsers block
`fetch()` of local audio over `file://`, so the drum samples won't load.

```bash
# easiest: double-click start.command, or:
python3 -m http.server 8000
# then open http://localhost:8000/
```

## Drum samples

TR-808 samples are **not** included in this repo (to keep it light and avoid
sample-licensing questions). Without them the game uses **synthesized** 808 drums,
which sound great and need no setup. To use sampled drums instead, drop your own
one-shots and loops into a `TR808 sounds/` folder (with `One_Shots/` and
`TR808_Loops/` subfolders); the fetch paths point there.

## Stack

Three.js (via CDN) · Web Audio API · vanilla JS — `index.html` (UI/CSS) + `game.js` (all logic).
