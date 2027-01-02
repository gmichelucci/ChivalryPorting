# ChivalryPorting

Open-source CLI & **Blender 4.2+** asset & map porting toolkit for local **Chivalry 2** (Unreal Engine 4.25+) installations — inspired by [FortnitePorting](https://github.com/h4lfheart/FortnitePorting).

> **Legal & Copyright Notice**
> **ChivalryPorting does NOT host, bundle, or distribute any Chivalry 2 assets.** All game models, textures, maps, and audio remain the exclusive property of Torn Banner Studios / Tripwire Interactive. This repository contains only open-source tooling that reads your **own legal local installation** of Chivalry 2 on your machine for personal study, rendering, and reference workflows.

## Features

- **Dual-Engine Backend (`CUE4Parse.CLI` + `UModel 64-bit`):**
  - **`cue4parse` (default):** Powered by `CUE4Parse` (same C# core used by FModel/FortnitePorting) — 0.2s `.pak` mount, wildcard folder batch exports, single-file **`.glb`** meshes, compact **`.png`** textures, and **`.umap` → `.json`** level layout exports.
  - **`umodel` (fallback):** Official portable UE Viewer 64-bit (`-game=ue4.25+`, `.gltf`/`.psk` + `.png`/`.dds`).
- **Zero-dependency Unreal `.pak` v9 indexer:** Auto-detects Steam (`AppID 1824220`) and Epic Games installations and indexes ~52,000 `.uasset` + 373 `.umap` files in under 1 second.
- **Category & keyword search:** Filter across `characters`, `helmets`, `weapons`, `shields`, `structures`, `props`, `textures`, and `maps`.
- **Blender 4.2+ Companion Add-on (`v1.1.0`):**
  - Batch-imports `.glb`/`.gltf` exports into an isolated `REF_Chivalry` collection with automatic **Principled BSDF** PBR wiring (`_C` Base Color, `_N` DirectX→OpenGL Normal Map, `_ARM` Roughness/Metallic).
  - Reconstructs exported **`.umap` JSON** level actor placements (`StaticMeshComponent` coordinates, rotations, and scales) directly inside Blender.

## Quickstart

```powershell
# 1. Clone and download portable CUE4Parse.CLI + UModel 64-bit
git clone https://github.com/gmichelucci/ChivalryPorting.git
cd ChivalryPorting
node src/cli.mjs setup

# 2. Verify local Chivalry 2 installation, maps, and engines
node src/cli.mjs detect

# 3. Search assets or maps
node src/cli.mjs list --category characters --query knight --limit 20
node src/cli.mjs maps --list --query Wardenglade

# 4. Export meshes + PBR textures (supports wildcards with cue4parse!)
node src/cli.mjs export "TBL/Content/Weapons/Polearm/Halberd/*.uasset" --out ./exports

# 5. Export .umap levels to JSON for Blender layout reconstruction
node src/cli.mjs maps --query Wardenglade --out ./exports/maps

# 6. Generate a text-only catalog of all meshes & maps in your local install
node src/cli.mjs catalog --out ./exports/chivalry2_assets_catalog.txt
```

## Notes on Chivalry 2 Animations (ACL)

Chivalry 2 compresses skeletal animations (`AnimSequence`) with Unreal's **Animation Compression Library (ACL)** configured globally via `TBLAnimBoneCompressionSettings`. Stock UModel and standard CUE4Parse CLI builds do not decode this custom ACL preset out-of-the-box; community ACL builds (see Gildor Forums Chivalry 2 / ACL threads) or custom CUE4Parse codec overrides are required for `.psa` animation export.

## Installing the Blender 4.2+ Add-on

1. Open **Blender 4.2+** → **Edit → Preferences → Add-ons → Install from Disk...**
2. Select `blender_addon/chivalry_porting_blender.py` and enable **ChivalryPorting — glTF & PBR Importer**.
3. Open the 3D Viewport sidebar (`N`) → **ChivalryPorting** tab.
4. Choose your `./exports` folder to import meshes (and optionally select any exported `.umap` `.json` to place map actors in Blender).

## Ready-Made Assets

If you want the ready-made assets, send an email to **gf.michelucci@gmail.com**.

## License

MIT — see [LICENSE](LICENSE). `CUE4Parse.CLI` and `UE Viewer (UModel)` are downloaded separately from their official upstream releases under their respective licenses.
