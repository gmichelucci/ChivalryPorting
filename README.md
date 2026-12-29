# ChivalryPorting

Open-source CLI & **Blender 4.2+** asset porting toolkit for local **Chivalry 2** (Unreal Engine 4.25+) installations — inspired by [FortnitePorting](https://github.com/h4lfheart/FortnitePorting).

> **Legal & Copyright Notice**
> **ChivalryPorting does NOT host, bundle, or distribute any Chivalry 2 assets.** All game models, textures, and audio remain the exclusive property of Torn Banner Studios / Tripwire Interactive. This repository contains only open-source tooling that reads your **own legal local installation** of Chivalry 2 on your machine for personal study, rendering, and reference workflows.

## Features

- **Zero-dependency Unreal `.pak` v9 indexer:** Auto-detects Steam (`AppID 1824220`) and Epic Games local installations and scans `pakchunk0-WindowsNoEditor.pak` (~52,000 `.uasset` entries) in under 1 second.
- **Category & keyword search:** Filter across `characters`, `helmets`, `weapons`, `shields`, `structures`, `props`, and `textures`.
- **Headless 3D export (`glTF 2.0` / `PSK` + `PNG` / `TGA` / `DDS`):** Safe `execFile` wrapper around official portable **UE Viewer (UModel 64-bit)** with `-game=ue4.25+` and `export_manifest.json` output.
- **Blender 4.2+ Companion Add-on:** Imports exported `.gltf` batches into an isolated `REF_Chivalry` collection and automatically wires **Principled BSDF** PBR textures (`_C` Base Color, `_N` DirectX→OpenGL Normal Map, `_ARM` Roughness/Metallic).

## Requirements

- Windows x64 with **Node.js 20+**
- A legal local installation of **Chivalry 2** (Steam or Epic Games)
- Optional: **Blender 4.2+** for the companion add-on (`blender_addon/chivalry_porting_blender.py`)

## Quickstart

```powershell
# 1. Clone and download official portable UModel 64-bit (from gildor.org)
git clone https://github.com/gmichelucci/ChivalryPorting.git
cd ChivalryPorting
node src/cli.mjs setup

# 2. Verify local Chivalry 2 installation and UModel
node src/cli.mjs detect

# 3. Search assets by category and keyword
node src/cli.mjs list --category characters --query knight --limit 20
node src/cli.mjs list --category weapons --query halberd --limit 20
node src/cli.mjs list --category structures --query wall --limit 20

# 4. Export selected assets to glTF 2.0 + PNG textures
node src/cli.mjs export `
  TBL/Content/Characters/Assets/AgKn_Plate/SKM_AgKn_Plate_Torso.uasset `
  TBL/Content/Weapons/Polearm/Halberd/SM_Polearm_Halberd_T3.uasset `
  --format gltf --tex png --out ./exports

# 5. (Optional) Generate a text-only catalog of all mesh paths in your local install
node src/cli.mjs catalog --out ./exports/chivalry2_assets_catalog.txt
```

## Installing the Blender 4.2+ Add-on

1. Open **Blender 4.2+** → **Edit → Preferences → Add-ons → Install from Disk...**
2. Select `blender_addon/chivalry_porting_blender.py` and enable **ChivalryPorting — glTF & PBR Importer**.
3. Open the 3D Viewport sidebar (`N`) → **ChivalryPorting** tab.
4. Pick your local `./exports` folder and click **Import Exported glTF Meshes**.

## Running Tests

```powershell
npm test
```

## License

MIT — see [LICENSE](LICENSE). UE Viewer (UModel) is downloaded separately from [gildor.org](https://www.gildor.org/en/projects/umodel) under its own MIT license.
