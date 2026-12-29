#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { autoDetectChivalry2Dir, listPakAssets, listPakMaps, resolveChivalryPaks } from './pak.mjs';
import { downloadCue4Parse, downloadOfficialUmodel, exportAssets, exportMaps, findCue4Parse, findUmodel } from './exporter.mjs';

const args = process.argv.slice(2);
const cmd = (args[0] || 'help').toLowerCase();

function getFlag(name, fallback = '') {
  const idx = args.indexOf(`--${name}`);
  if (idx >= 0 && idx + 1 < args.length && !args[idx + 1].startsWith('--')) return args[idx + 1];
  const eq = args.find(a => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : fallback;
}

function hasFlag(name) {
  return args.includes(`--${name}`);
}

function positionalArgs() {
  const out = [];
  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      if (!a.includes('=') && i + 1 < args.length && !args[i + 1].startsWith('--')) i++;
      continue;
    }
    out.push(a);
  }
  return out;
}

function printHelp() {
  console.log(`ChivalryPorting v1.1.0 — Local Asset & Map Porting Toolkit for Chivalry 2 (UE 4.25+)

Usage:
  chivalry-porting detect [--path <dir>]
  chivalry-porting setup [--cue4parse-only | --umodel-only]
  chivalry-porting list [--category all|characters|helmets|weapons|shields|structures|props|textures] [--query <words>] [--limit 60] [--path <dir>]
  chivalry-porting export <uasset_or_wildcard...> [--engine auto|cue4parse|umodel] [--format gltf|psk|usd] [--tex png|tga|dds|webp] [--game ue4.25+] [--out ./exports] [--path <dir>]
  chivalry-porting maps [--list] [--query <name>] [--out ./exports/maps] [--path <dir>]
  chivalry-porting catalog [--out ./exports/chivalry2_assets_catalog.txt] [--path <dir>]

Engines:
  cue4parse (default): Fast CUE4Parse.CLI (.glb single-file meshes, compact .png, wildcards, and .umap JSON maps)
  umodel   (fallback): Official portable UE Viewer 64-bit (.gltf/.psk + .png/.dds)

Note: Requires your own legal local installation of Chivalry 2. No game assets are bundled or distributed.`);
}

try {
  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    printHelp();
  } else if (cmd === 'detect') {
    const explicit = getFlag('path');
    const gameDir = explicit || autoDetectChivalry2Dir();
    const c4p = findCue4Parse(getFlag('cue4parse'));
    const umodel = findUmodel(getFlag('umodel'));
    const pakInfo = gameDir ? resolveChivalryPaks(gameDir) : null;
    const mapInfo = gameDir ? listPakMaps(gameDir, { limit: 1 }) : null;
    console.log(JSON.stringify({
      chivalry2Found: Boolean(pakInfo),
      gameRoot: pakInfo?.gameRoot || null,
      paksDir: pakInfo?.paksDir || null,
      paks: pakInfo?.paks.map(p => ({ fileName: p.fileName, sizeMB: p.sizeMB, version: p.version, encryptedIndex: p.encryptedIndex })) || [],
      totalMaps: mapInfo?.totalMaps || 0,
      cue4parseFound: Boolean(c4p),
      cue4parsePath: c4p || null,
      umodelFound: Boolean(umodel),
      umodelPath: umodel || null
    }, null, 2));
  } else if (cmd === 'setup') {
    if (!hasFlag('umodel-only')) {
      console.log('Downloading portable CUE4Parse.CLI (Win64) from GitHub...');
      console.log(`CUE4Parse ready at: ${await downloadCue4Parse()}`);
    }
    if (!hasFlag('cue4parse-only')) {
      console.log('Downloading official portable UE Viewer (UModel 64-bit) from gildor.org...');
      console.log(`UModel ready at: ${await downloadOfficialUmodel()}`);
    }
  } else if (cmd === 'list') {
    const res = listPakAssets(getFlag('path'), {
      category: getFlag('category', 'all'),
      query: getFlag('query', ''),
      limit: Number(getFlag('limit', '60'))
    });
    if (hasFlag('json')) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`Found ${res.totalMatched} matching assets (out of ${res.totalUassets} total .uasset) in ${res.paksDir}:\n`);
      for (const a of res.assets) console.log(`  ${a}`);
    }
  } else if (cmd === 'maps') {
    if (hasFlag('list')) {
      const r = listPakMaps(getFlag('path'), { query: getFlag('query', ''), limit: Number(getFlag('limit', '0')) });
      console.log(`Found ${r.matched} matching .umap files (out of ${r.totalMaps} total):\n`);
      for (const m of r.maps) console.log(`  ${m}`);
    } else {
      const manifest = await exportMaps({
        gamePath: getFlag('path'),
        query: getFlag('query', ''),
        mapPaths: positionalArgs(),
        outDir: getFlag('out', './exports/maps'),
        gameTag: getFlag('game', 'ue4.25+'),
        cue4parsePath: getFlag('cue4parse')
      });
      console.log(JSON.stringify({
        outDir: manifest.outDir,
        requestedMaps: manifest.requestedMaps,
        exportedMaps: manifest.exportedMaps,
        sample: manifest.maps.slice(0, 15).map(m => `${m.file} (${m.sizeKB} KB)`)
      }, null, 2));
    }
  } else if (cmd === 'catalog') {
    const outPath = path.resolve(getFlag('out', './exports/chivalry2_assets_catalog.txt'));
    const cats = ['characters', 'helmets', 'weapons', 'shields', 'structures', 'props'];
    const lines = ['# Chivalry 2 Local Asset & Map Path Catalog (generated from local installation)', ''];
    for (const c of cats) {
      const r = listPakAssets(getFlag('path'), { category: c, limit: 0 });
      lines.push(`## ${c.toUpperCase()} (${r.totalMatched})`, ...r.assets, '');
    }
    const maps = listPakMaps(getFlag('path'), { limit: 0 });
    lines.push(`## MAPS (${maps.totalMaps})`, ...maps.maps, '');
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, lines.join('\n'), 'utf8');
    console.log(`Catalog written to ${outPath} (${lines.length} lines)`);
  } else if (cmd === 'export') {
    const assets = positionalArgs();
    const manifest = await exportAssets({
      gamePath: getFlag('path'),
      assetPaths: assets,
      outDir: getFlag('out', './exports'),
      engine: getFlag('engine', 'auto'),
      format: getFlag('format', 'gltf'),
      textureFormat: getFlag('tex', 'png'),
      gameTag: getFlag('game', 'ue4.25+'),
      includeAnims: hasFlag('anims'),
      umodelPath: getFlag('umodel'),
      cue4parsePath: getFlag('cue4parse')
    });
    console.log(JSON.stringify({
      engine: manifest.engine,
      outDir: manifest.outDir,
      exportedMeshes: manifest.meshes.length,
      exportedTextures: manifest.textures.length,
      results: manifest.results,
      meshes: manifest.meshes.slice(0, 25).map(m => m.file)
    }, null, 2));
  } else {
    console.error(`Unknown command: ${cmd}`);
    printHelp();
    process.exit(1);
  }
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
