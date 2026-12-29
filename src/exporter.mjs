import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveChivalryPaks } from './pak.mjs';

const execFileAsync = promisify(execFile);
const __dir = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dir, '..');
const LOCAL_UMODEL_DIR = path.join(REPO_ROOT, 'tools', 'umodel');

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

export async function downloadOfficialUmodel() {
  const headers = {
    Referer: 'https://www.gildor.org/downloads',
    'User-Agent': 'ChivalryPorting/1.0'
  };
  const pageRes = await fetch('https://www.gildor.org/downloads', { headers, signal: AbortSignal.timeout(20000) });
  if (!pageRes.ok) throw new Error(`Failed to reach gildor.org/downloads (HTTP ${pageRes.status})`);
  const html = await pageRes.text();
  const match = html.match(/href="([^"]*umodel_win32\.zip[^"]*)"/i);
  if (!match) throw new Error('Could not locate umodel_win32.zip link on gildor.org/downloads');
  const dlUrl = match[1].startsWith('http') ? match[1] : `https://www.gildor.org/${match[1].replace(/^\/+/, '')}`;

  const zipRes = await fetch(dlUrl, { headers, signal: AbortSignal.timeout(60000) });
  if (!zipRes.ok) throw new Error(`Failed to download UModel (HTTP ${zipRes.status})`);
  const buf = Buffer.from(await zipRes.arrayBuffer());
  if (buf.length < 10000 || buf.slice(0, 2).toString('ascii') !== 'PK') {
    throw new Error('Downloaded archive does not look like a valid ZIP file.');
  }

  fs.mkdirSync(LOCAL_UMODEL_DIR, { recursive: true });
  const tmpZip = path.join(os.tmpdir(), `chivalry_porting_umodel_${Date.now()}.zip`);
  fs.writeFileSync(tmpZip, buf);
  try {
    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', 'Expand-Archive -LiteralPath $env:CP_ZIP -DestinationPath $env:CP_DEST -Force'],
      { env: { ...process.env, CP_ZIP: tmpZip, CP_DEST: LOCAL_UMODEL_DIR }, windowsHide: true, timeout: 60000 }
    );
  } finally {
    try { fs.unlinkSync(tmpZip); } catch {}
  }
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

export async function exportAssets({
  gamePath = '',
  assetPaths = [],
  outDir = path.join(REPO_ROOT, 'exports'),
  format = 'gltf',
  textureFormat = 'png',
  gameTag = 'ue4.25+',
  includeAnims = false,
  umodelPath = ''
} = {}) {
  const exe = findUmodel(umodelPath);
  if (!exe) {
    throw new Error('UModel (umodel_64.exe) not found. Run `node src/cli.mjs setup` or set UMODEL_PATH.');
  }
  const safeAssets = assetPaths.map(sanitizeAssetPath);
  if (safeAssets.length === 0) throw new Error('Provide at least one .uasset path to export.');
  if (!/^[a-z0-9._+-]{2,20}$/i.test(gameTag)) throw new Error(`Invalid -game tag: ${gameTag}`);

  const resolved = resolveChivalryPaks(gamePath);
  const absOut = path.resolve(outDir);
  fs.mkdirSync(absOut, { recursive: true });

  const meshFlag = format === 'psk' ? '-psk' : '-gltf';
  const texFlag = textureFormat === 'dds' ? '-dds' : (textureFormat === 'tga' ? '' : '-png');
  const startMs = Date.now();
  const results = [];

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
      const { stdout, stderr } = await execFileAsync(exe, args, {
        cwd: path.dirname(exe),
        timeout: 120000,
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true
      });
      const combined = [stdout, stderr].filter(Boolean).join('\n');
      const m = combined.match(/Exported\s+(\d+)\/(\d+)\s+objects/i);
      const count = m ? Number(m[1]) : 0;
      const err = /\*\*\*\s*ERROR:/i.test(combined);
      results.push({ asset, ok: !err && count > 0, exportedObjects: count, error: err ? combined.slice(-300) : null });
    } catch (e) {
      results.push({ asset, ok: false, exportedObjects: 0, error: e.message });
    }
  }

  const exported = listFilesRecursive(absOut)
    .filter(f => f.mtimeMs >= startMs - 2000)
    .map(f => ({ file: path.relative(absOut, f.fullPath), fullPath: f.fullPath, sizeKB: f.sizeKB }));

  const manifest = {
    generatedAt: new Date().toISOString(),
    game: 'Chivalry 2',
    gameTag,
    format,
    textureFormat,
    outDir: absOut,
    results,
    meshes: exported.filter(f => /\.(?:gltf|glb|psk|pskx)$/i.test(f.file)),
    textures: exported.filter(f => /\.(?:png|tga|dds|hdr)$/i.test(f.file))
  };
  fs.writeFileSync(path.join(absOut, 'export_manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  return manifest;
}
