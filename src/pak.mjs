import fs from 'node:fs';
import path from 'node:path';

export const CHIVALRY2_STEAM_APP_ID = '1824220';
export const UE_PAK_MAGIC = Buffer.from([0xE1, 0x12, 0x6F, 0x5A]); // 0x5A6F12E1 LE
const MAX_INDEX_BYTES = 128 * 1024 * 1024;

export function parsePakFooterBuffer(tail, fileSize = 0) {
  if (!Buffer.isBuffer(tail) || tail.length < 28) return null;
  const mi = tail.lastIndexOf(UE_PAK_MAGIC);
  if (mi < 0 || mi + 24 > tail.length) return null;

  const version = tail.readUInt32LE(mi + 4);
  const indexOffset = Number(tail.readBigInt64LE(mi + 8));
  const indexSize = Number(tail.readBigInt64LE(mi + 16));
  const encryptedIndex = mi >= 1 ? tail[mi - 1] === 1 : false;

  const compression = [];
  for (let i = 0; i < 5; i++) {
    const start = mi + 44 + i * 32;
    if (start + 32 > tail.length) break;
    const name = tail.slice(start, start + 32).toString('ascii').replace(/\0.*$/, '').trim();
    if (name && /^[A-Za-z0-9_.-]+$/.test(name)) compression.push(name);
  }

  return {
    sizeMB: Number((fileSize / (1024 * 1024)).toFixed(1)),
    version,
    encryptedIndex,
    indexOffset,
    indexSize,
    compression
  };
}

export function readPakFooter(pakPath) {
  const st = fs.statSync(pakPath);
  if (st.size < 64) return null;
  const tailLen = Math.min(256, st.size);
  const fd = fs.openSync(pakPath, 'r');
  try {
    const tail = Buffer.alloc(tailLen);
    fs.readSync(fd, tail, 0, tailLen, st.size - tailLen);
    const parsed = parsePakFooterBuffer(tail, st.size);
    if (!parsed) return null;
    return { path: pakPath, fileName: path.basename(pakPath), ...parsed };
  } finally {
    fs.closeSync(fd);
  }
}

function detectSteamGameDir(appId = CHIVALRY2_STEAM_APP_ID) {
  const steamRoots = ['C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam'];
  const libs = new Set(steamRoots);
  for (const root of steamRoots) {
    const vdf = path.join(root, 'steamapps', 'libraryfolders.vdf');
    if (!fs.existsSync(vdf)) continue;
    try {
      const txt = fs.readFileSync(vdf, 'utf8');
      for (const m of txt.matchAll(/"path"\s+"([^"]+)"/gi)) {
        libs.add(m[1].replace(/\\\\/g, '\\'));
      }
    } catch {}
  }
  for (const lib of libs) {
    const acf = path.join(lib, 'steamapps', `appmanifest_${appId}.acf`);
    if (!fs.existsSync(acf)) continue;
    try {
      const m = fs.readFileSync(acf, 'utf8').match(/"installdir"\s+"([^"]+)"/i);
      if (m) {
        const dir = path.join(lib, 'steamapps', 'common', m[1]);
        if (fs.existsSync(dir)) return dir;
      }
    } catch {}
  }
  return null;
}

function detectEpicGameDir() {
  const manifest = 'C:\\ProgramData\\Epic\\UnrealEngineLauncher\\LauncherInstalled.dat';
  if (!fs.existsSync(manifest)) return null;
  try {
    const data = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    const list = Array.isArray(data?.InstallationList) ? data.InstallationList : [];
    const hit = list.find(i => /chivalry\s*2|peppermint/i.test(`${i.AppName || ''} ${i.InstallLocation || ''}`));
    if (hit?.InstallLocation && fs.existsSync(hit.InstallLocation)) return hit.InstallLocation;
  } catch {}
  return null;
}

export function autoDetectChivalry2Dir() {
  return detectSteamGameDir(CHIVALRY2_STEAM_APP_ID) || detectEpicGameDir();
}

function findUnrealPaksRecursive(dir, depth = 0, out = []) {
  if (depth > 4) return out;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (!e.isDirectory() && e.name.toLowerCase().endsWith('.pak')) {
      try {
        const footer = readPakFooter(full);
        if (footer) out.push(footer);
      } catch {}
    } else if (e.isDirectory() && !/^(?:ThirdParty|CEF3|locales|EasyAntiCheat|Redist)$/i.test(e.name)) {
      findUnrealPaksRecursive(full, depth + 1, out);
    }
  }
  return out;
}

export function resolveChivalryPaks(inputPath) {
  let raw = String(inputPath || '').trim().replace(/^["']|["']$/g, '');
  if (!raw) {
    raw = autoDetectChivalry2Dir() || '';
    if (!raw) {
      throw new Error('Chivalry 2 installation not auto-detected. Pass --path "<path-to-Chivalry-2-or-Paks>".');
    }
  }
  raw = path.resolve(raw);
  if (!fs.existsSync(raw)) throw new Error(`Path not found: ${raw}`);

  if (raw.toLowerCase().endsWith('.url')) {
    const m = fs.readFileSync(raw, 'utf8').match(/steam:\/\/rungameid\/(\d+)/i);
    if (!m) throw new Error(`Unsupported .url shortcut: ${raw}`);
    const dir = detectSteamGameDir(m[1]);
    if (!dir) throw new Error(`Could not locate Steam AppID ${m[1]} on disk.`);
    raw = dir;
  }

  const st = fs.statSync(raw);
  if (st.isFile()) {
    const footer = readPakFooter(raw);
    if (!footer) throw new Error(`Not a valid Unreal Engine .pak file: ${raw}`);
    return { gameRoot: path.dirname(raw), paksDir: path.dirname(raw), paks: [footer] };
  }

  const paks = findUnrealPaksRecursive(raw).sort((a, b) => b.sizeMB - a.sizeMB);
  if (paks.length === 0) throw new Error(`No Unreal .pak archives found inside: ${raw}`);
  const paksDir = path.dirname(paks[0].path);
  return {
    gameRoot: raw,
    paksDir,
    paks: paks.filter(p => path.dirname(p.path).toLowerCase() === paksDir.toLowerCase())
  };
}

export function classifyAsset(relPath, category = 'all') {
  const isTexOrMat = /(?:^|\/)(?:T_|MI_|M_|MAT_)|(?:_C|_N|_M|_ARM|_U|_ORM|_D|_R|_S|_Mask|_Mat|_Inst|_Physics|_Skeleton)\.uasset$/i.test(relPath);
  const cat = String(category || 'all').toLowerCase();
  if (cat === 'textures') return isTexOrMat;
  if (cat === 'helmets') return !isTexOrMat && /Helmet|Helm|Crown|Hood/i.test(relPath) && /SKM_|SK_|SM_/i.test(relPath);
  if (cat === 'characters') return !isTexOrMat && /Characters\/Assets\/|SKM_/i.test(relPath);
  if (cat === 'shields') return !isTexOrMat && /Shield/i.test(relPath) && /(?:SM|SKM|SK)_/i.test(relPath);
  if (cat === 'weapons') return !isTexOrMat && /Weapons\//i.test(relPath) && /(?:SM|SKM|SK)_/i.test(relPath);
  if (cat === 'structures') return !isTexOrMat && /Environments\/Architecture\//i.test(relPath) && /SM_/i.test(relPath);
  if (cat === 'props') return !isTexOrMat && /(?:Environments\/Props|Interactables)\//i.test(relPath) && /(?:SM|SKM|SK)_/i.test(relPath);
  return true;
}

export function listPakAssets(inputPath, { category = 'all', query = '', limit = 60 } = {}) {
  const resolved = resolveChivalryPaks(inputPath);
  const tokens = String(query || '').toLowerCase().trim().split(/\s+/).filter(Boolean);
  const maxItems = limit === 0 ? Infinity : Math.max(1, Number(limit) || 60);

  let totalUassets = 0;
  let totalMatched = 0;
  const assets = [];

  for (const pak of resolved.paks) {
    if (pak.encryptedIndex || pak.indexSize <= 0 || pak.indexSize > MAX_INDEX_BYTES) continue;
    const fd = fs.openSync(pak.path, 'r');
    try {
      const buf = Buffer.alloc(pak.indexSize);
      fs.readSync(fd, buf, 0, pak.indexSize, pak.indexOffset);
      const hits = buf.toString('latin1').match(/[A-Za-z0-9_\/\.\-]{4,}\.uasset/g) || [];
      totalUassets += hits.length;
      for (const h of hits) {
        if (!classifyAsset(h, category)) continue;
        const low = h.toLowerCase();
        if (tokens.length && !tokens.every(t => low.includes(t))) continue;
        totalMatched++;
        if (assets.length < maxItems) assets.push(h);
      }
    } finally {
      fs.closeSync(fd);
    }
  }

  return {
    gameRoot: resolved.gameRoot,
    paksDir: resolved.paksDir,
    paks: resolved.paks.map(({ fileName, sizeMB, version, encryptedIndex, compression }) => ({
      fileName, sizeMB, version, encryptedIndex, compression
    })),
    totalUassets,
    category,
    query,
    totalMatched,
    assets
  };
}

export function listPakMaps(inputPath, { query = '', limit = 0 } = {}) {
  const resolved = resolveChivalryPaks(inputPath);
  const tokens = String(query || '').toLowerCase().trim().split(/\s+/).filter(Boolean);
  const maxItems = limit === 0 ? Infinity : Math.max(1, Number(limit) || 100);
  const maps = [];
  let totalMaps = 0;

  for (const pak of resolved.paks) {
    if (pak.encryptedIndex || pak.indexSize <= 0 || pak.indexSize > MAX_INDEX_BYTES) continue;
    const fd = fs.openSync(pak.path, 'r');
    try {
      const buf = Buffer.alloc(pak.indexSize);
      fs.readSync(fd, buf, 0, pak.indexSize, pak.indexOffset);
      const hits = buf.toString('latin1').match(/[A-Za-z0-9_\/\.\-]{4,}\.umap/gi) || [];
      totalMaps += hits.length;
      for (const h of hits) {
        const low = h.toLowerCase();
        if (tokens.length && !tokens.every(t => low.includes(t))) continue;
        if (maps.length < maxItems) maps.push(h);
      }
    } finally {
      fs.closeSync(fd);
    }
  }

  return {
    gameRoot: resolved.gameRoot,
    paksDir: resolved.paksDir,
    totalMaps,
    matched: maps.length,
    maps
  };
}
