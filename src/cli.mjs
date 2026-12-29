#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { autoDetectChivalry2Dir, listPakAssets, resolveChivalryPaks } from './pak.mjs';
import { downloadOfficialUmodel, exportAssets, findUmodel } from './exporter.mjs';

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
  console.log(`ChivalryPorting v1.0.0 — Local Asset Porting Toolkit for Chivalry 2 (UE 4.25+)

Usage:
  chivalry-porting detect [--path <dir>]
  chivalry-porting setup
  chivalry-porting list [--category all|characters|helmets|weapons|shields|structures|props|textures] [--query <words>] [--limit 60] [--path <dir>]
  chivalry-porting export <uasset1> [uasset2...] [--format gltf|psk] [--tex png|tga|dds] [--game ue4.25+] [--out ./exports] [--path <dir>]
  chivalry-porting catalog [--out ./exports/catalog.txt] [--path <dir>]

Note: Requires your own legal local installation of Chivalry 2. No game assets are bundled or distributed.`);
}

try {
  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    printHelp();
  } else if (cmd === 'detect') {
    const explicit = getFlag('path');
    const gameDir = explicit || autoDetectChivalry2Dir();
    const umodel = findUmodel(getFlag('umodel'));
    const pakInfo = gameDir ? resolveChivalryPaks(gameDir) : null;
    console.log(JSON.stringify({
      chivalry2Found: Boolean(pakInfo),
      gameRoot: pakInfo?.gameRoot || null,
      paksDir: pakInfo?.paksDir || null,
      paks: pakInfo?.paks.map(p => ({ fileName: p.fileName, sizeMB: p.sizeMB, version: p.version, encryptedIndex: p.encryptedIndex })) || [],
      umodelFound: Boolean(umodel),
      umodelPath: umodel || null
    }, null, 2));
  } else if (cmd === 'setup') {
    console.log('Downloading official portable UE Viewer (UModel 64-bit) from gildor.org...');
    const exe = await downloadOfficialUmodel();
    console.log(`UModel ready at: ${exe}`);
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
  } else if (cmd === 'catalog') {
    const outPath = path.resolve(getFlag('out', './exports/chivalry2_assets_catalog.txt'));
    const cats = ['characters', 'helmets', 'weapons', 'shields', 'structures', 'props'];
    const lines = ['# Chivalry 2 Local Asset Path Catalog (generated from local installation)', ''];
    for (const c of cats) {
      const r = listPakAssets(getFlag('path'), { category: c, limit: 0 });
      lines.push(`## ${c.toUpperCase()} (${r.totalMatched})`, ...r.assets, '');
    }
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, lines.join('\n'), 'utf8');
    console.log(`Catalog written to ${outPath} (${lines.length} lines)`);
  } else if (cmd === 'export') {
    const assets = positionalArgs();
    const manifest = await exportAssets({
      gamePath: getFlag('path'),
      assetPaths: assets,
      outDir: getFlag('out', './exports'),
      format: getFlag('format', 'gltf'),
      textureFormat: getFlag('tex', 'png'),
      gameTag: getFlag('game', 'ue4.25+'),
      includeAnims: hasFlag('anims'),
      umodelPath: getFlag('umodel')
    });
    console.log(JSON.stringify({
      outDir: manifest.outDir,
      exportedMeshes: manifest.meshes.length,
      exportedTextures: manifest.textures.length,
      results: manifest.results,
      meshes: manifest.meshes.map(m => m.file)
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
