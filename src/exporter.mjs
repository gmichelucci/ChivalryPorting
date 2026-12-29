import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { listPakMaps, resolveChivalryPaks } from './pak.mjs';

const execFileAsync = promisify(execFile);
const __dir = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dir, '..');
const LOCAL_UMODEL_DIR = path.join(REPO_ROOT, 'tools', 'umodel');
const LOCAL_CUE4PARSE_DIR = path.join(REPO_ROOT, 'tools', 'cue4parse');
const CUE4PARSE_CLI_URL = 'https://github.com/joric/CUE4Parse.CLI/releases/download/cli-0.2.0/CUE4Parse.CLI-0.2.0-Win64-bin.zip';

export function sanitizeAssetPath(raw) {
  const clean = String(raw || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean || clean.startsWith('-') || clean.includes('..') || /[\r\n\0]/.test(clean)) {
    throw new Error(`Invalid asset path: ${raw}`);
  }
  return clean;
}

export function findUmodel(explicitPath = '') {
  const candidates = [
    explicitPath,
    process.env.UMODEL_PATH,
    path.join(LOCAL_UMODEL_DIR, 'umodel_64.exe'),
    path.join(LOCAL_UMODEL_DIR, 'umodel.exe'),
    'C:\\V0id\\02_plugins_automations_rules\\mcp-gateway\\rea-tools\\umodel\\umodel_64.exe'
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return path.resolve(c);
  }
  return '';
}

export function findCue4Parse(explicitPath = '') {
  const candidates = [
    explicitPath,
    process.env.CUE4PARSE_PATH,
    path.join(LOCAL_CUE4PARSE_DIR, 'cue4parse.exe'),
    'C:\\V0id\\02_plugins_automations_rules\\mcp-gateway\\rea-tools\\cue4parse\\cue4parse.exe'
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return path.resolve(c);
  }
  return '';
}

async function extractZipBuffer(buf, destDir, label) {
  if (buf.length < 10000 || buf.slice(0, 2).toString('ascii') !== 'PK') {
    throw new Error(`Downloaded ${label} archive does not look like a valid ZIP file.`);
  }
  fs.mkdirSync(destDir, { recursive: true });
  const tmpZip = path.join(os.tmpdir(), `chivalry_porting_${label}_${Date.now()}.zip`);
  fs.writeFileSync(tmpZip, buf);
  try {
    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', 'Expand-Archive -LiteralPath $env:CP_ZIP -DestinationPath $env:CP_DEST -Force'],
      { env: { ...process.env, CP_ZIP: tmpZip, CP_DEST: destDir }, windowsHide: true, timeout: 90000 }
    );
  } finally {
    try { fs.unlinkSync(tmpZip); } catch {}
  }
}

export async function downloadCue4Parse() {
  const res = await fetch(CUE4PARSE_CLI_URL, {
    headers: { 'User-Agent': 'ChivalryPorting/1.1' },
    redirect: 'follow',
    signal: AbortSignal.timeout(90000)
  });
  if (!res.ok) throw new Error(`Failed to download CUE4Parse.CLI (HTTP ${res.status})`);
  await extractZipBuffer(Buffer.from(await res.arrayBuffer()), LOCAL_CUE4PARSE_DIR, 'cue4parse');
  const exe = findCue4Parse();
  if (!exe) throw new Error('CUE4Parse.CLI extracted but cue4parse.exe was not found.');
  return exe;
}

export async function downloadOfficialUmodel() {
  const headers = {
    Referer: 'https://www.gildor.org/downloads',
    'User-Agent': 'ChivalryPorting/1.1'
  };
  const pageRes = await fetch('https://www.gildor.org/downloads', { headers, signal: AbortSignal.timeout(20000) });
  if (!pageRes.ok) throw new Error(`Failed to reach gildor.org/downloads (HTTP ${pageRes.status})`);
  const html = await pageRes.text();
  const match = html.match(/href="([^"]*umodel_win32\.zip[^"]*)"/i);
  if (!match) throw new Error('Could not locate umodel_win32.zip link on gildor.org/downloads');
  const dlUrl = match[1].startsWith('http') ? match[1] : `https://www.gildor.org/${match[1].replace(/^\/+/, '')}`;

  const zipRes = await fetch(dlUrl, { headers, signal: AbortSignal.timeout(60000) });
  if (!zipRes.ok) throw new Error(`Failed to download UModel (HTTP ${zipRes.status})`);
  await extractZipBuffer(Buffer.from(await zipRes.arrayBuffer()), LOCAL_UMODEL_DIR, 'umodel');
  const exe = findUmodel();
  if (!exe) throw new Error('UModel extracted but umodel_64.exe was not found.');
  return exe;
}

function listFilesRecursive(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) listFilesRecursive(full, out);
    else {
      const st = fs.statSync(full);
      out.push({ fullPath: full, sizeKB: Number((st.size / 1024).toFixed(1)), mtimeMs: st.mtimeMs });
    }
  }
  return out;
}

function toCue4ParseGame(tag) {
  const t = String(tag || 'ue4.25+').trim();
  if (/^GAME_/i.test(t)) return t;
  if (t === 'ue4.25+') return 'GAME_UE4_25_Plus';
  const m = t.match(/^ue(\d+)\.(\d+)$/i);
  return m ? `GAME_UE${m[1]}_${m[2]}` : 'GAME_UE4_25_Plus';
}

export async function exportAssets({
  gamePath = '',
  assetPaths = [],
  outDir = path.join(REPO_ROOT, 'exports'),
  format = 'gltf',
  textureFormat = 'png',
  gameTag = 'ue4.25+',
  includeAnims = false,
  engine = 'auto',
  umodelPath = '',
  cue4parsePath = ''
} = {}) {
  const safeAssets = assetPaths.map(sanitizeAssetPath);
  if (safeAssets.length === 0) throw new Error('Provide at least one .uasset path or wildcard pattern to export.');
  if (!/^[a-z0-9._+-]{2,28}$/i.test(gameTag)) throw new Error(`Invalid -game tag: ${gameTag}`);

  const c4pExe = findCue4Parse(cue4parsePath);
  const umodelExe = findUmodel(umodelPath);
  const chosenEngine = engine === 'cue4parse'
    ? 'cue4parse'
    : (engine === 'umodel' ? 'umodel' : (c4pExe ? 'cue4parse' : 'umodel'));

  const resolved = resolveChivalryPaks(gamePath);
  const absOut = path.resolve(outDir);
  fs.mkdirSync(absOut, { recursive: true });

  const startMs = Date.now();
  const results = [];

  if (chosenEngine === 'cue4parse') {
    if (!c4pExe) throw new Error('cue4parse.exe not found. Run `node src/cli.mjs setup` or pass --engine umodel.');
    const meshFmt = format === 'psk' ? 'ActorX' : (format === 'usd' ? 'USD' : 'Gltf2');
    const texMap = { png: 'Png', tga: 'Tga', jpeg: 'Jpeg', jpg: 'Jpeg', webp: 'Webp' };
    const texFmt = texMap[String(textureFormat || 'png').toLowerCase()] || 'Png';
    const c4pGame = toCue4ParseGame(gameTag);

    const args = [
      '-i', resolved.paksDir,
      '-g', c4pGame,
      '--mesh-format', meshFmt,
      '--texture-format', texFmt,
      '-o', absOut,
      '-y'
    ];
    for (const a of safeAssets) {
      args.push('-p', a.includes('*') || /\.(?:uasset|umap)$/i.test(a) ? a : `${a}.uasset`);
    }

    try {
      const { stdout, stderr } = await execFileAsync(c4pExe, args, {
        cwd: path.dirname(c4pExe),
        timeout: 600000,
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true
      });
      const out = [stdout, stderr].filter(Boolean).join('\n');
      const m = out.match(/Processed\s+(\d+)\s+packages/i);
      results.push({ engine: 'cue4parse', patterns: safeAssets, ok: true, processedPackages: m ? Number(m[1]) : safeAssets.length });
    } catch (e) {
      results.push({ engine: 'cue4parse', patterns: safeAssets, ok: false, error: e.message });
    }
  } else {
    if (!umodelExe) throw new Error('UModel (umodel_64.exe) not found. Run `node src/cli.mjs setup` or set UMODEL_PATH.');
    const meshFlag = format === 'psk' ? '-psk' : '-gltf';
    const texFlag = textureFormat === 'dds' ? '-dds' : (textureFormat === 'tga' ? '' : '-png');

    for (const asset of safeAssets) {
      const args = [
        `-path=${resolved.paksDir}`,
        `-game=${gameTag}`,
        ...(includeAnims ? [] : ['-noanim']),
        '-export',
        meshFlag,
        ...(texFlag ? [texFlag] : []),
        `-out=${absOut}`,
        asset
      ];
      try {
        const { stdout, stderr } = await execFileAsync(umodelExe, args, {
          cwd: path.dirname(umodelExe),
          timeout: 120000,
          maxBuffer: 8 * 1024 * 1024,
          windowsHide: true
        });
        const combined = [stdout, stderr].filter(Boolean).join('\n');
        const m = combined.match(/Exported\s+(\d+)\/(\d+)\s+objects/i);
        const count = m ? Number(m[1]) : 0;
        const err = /\*\*\*\s*ERROR:/i.test(combined);
        results.push({ engine: 'umodel', asset, ok: !err && count > 0, exportedObjects: count, error: err ? combined.slice(-300) : null });
      } catch (e) {
        results.push({ engine: 'umodel', asset, ok: false, exportedObjects: 0, error: e.message });
      }
    }
  }

  const exported = listFilesRecursive(absOut)
    .filter(f => f.mtimeMs >= startMs - 2000)
    .map(f => ({ file: path.relative(absOut, f.fullPath), fullPath: f.fullPath, sizeKB: f.sizeKB }));

  const manifest = {
    generatedAt: new Date().toISOString(),
    game: 'Chivalry 2',
    engine: chosenEngine,
    gameTag,
    format,
    textureFormat,
    outDir: absOut,
    results,
    meshes: exported.filter(f => /\.(?:gltf|glb|psk|pskx|usda)$/i.test(f.file)),
    textures: exported.filter(f => /\.(?:png|tga|dds|hdr|webp|jpg|jpeg)$/i.test(f.file))
  };
  fs.writeFileSync(path.join(absOut, 'export_manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  return manifest;
}

export async function exportMaps({
  gamePath = '',
  query = '',
  mapPaths = [],
  outDir = path.join(REPO_ROOT, 'exports', 'maps'),
  gameTag = 'ue4.25+',
  cue4parsePath = ''
} = {}) {
  const c4pExe = findCue4Parse(cue4parsePath);
  if (!c4pExe) throw new Error('cue4parse.exe is required for .umap map export. Run `node src/cli.mjs setup`.');

  const resolved = resolveChivalryPaks(gamePath);
  const targets = mapPaths.length > 0
    ? mapPaths.map(sanitizeAssetPath)
    : listPakMaps(gamePath, { query, limit: 0 }).maps;

  if (targets.length === 0) throw new Error(`No .umap files matched query "${query}".`);

  const absOut = path.resolve(outDir);
  fs.mkdirSync(absOut, { recursive: true });
  const c4pGame = toCue4ParseGame(gameTag);

  const listFile = path.join(os.tmpdir(), `chivalry_maps_${Date.now()}.txt`);
  fs.writeFileSync(listFile, targets.join('\n'), 'utf8');
  const startMs = Date.now();
  try {
    await execFileAsync(
      c4pExe,
      ['-i', resolved.paksDir, '-g', c4pGame, '-f', 'json', '-c', listFile, '-o', absOut, '-y'],
      { cwd: path.dirname(c4pExe), timeout: 900000, maxBuffer: 16 * 1024 * 1024, windowsHide: true }
    );
  } finally {
    try { fs.unlinkSync(listFile); } catch {}
  }

  const exported = listFilesRecursive(absOut)
    .filter(f => f.mtimeMs >= startMs - 2000 && f.fullPath.toLowerCase().endsWith('.json'))
    .map(f => ({ file: path.relative(absOut, f.fullPath), fullPath: f.fullPath, sizeKB: f.sizeKB }));

  const manifest = {
    generatedAt: new Date().toISOString(),
    game: 'Chivalry 2',
    engine: 'cue4parse',
    gameTag: c4pGame,
    outDir: absOut,
    requestedMaps: targets.length,
    exportedMaps: exported.length,
    maps: exported
  };
  fs.writeFileSync(path.join(absOut, 'maps_manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  return manifest;
}
