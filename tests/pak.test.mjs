import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { classifyAsset, parsePakFooterBuffer, UE_PAK_MAGIC } from '../src/pak.mjs';
import { sanitizeAssetPath } from '../src/exporter.mjs';

test('parsePakFooterBuffer decodes UE4 Pak v9 footer', () => {
  const buf = Buffer.alloc(256, 0);
  buf[19] = 0; // bEncryptedIndex = false
  UE_PAK_MAGIC.copy(buf, 20);
  buf.writeUInt32LE(9, 24);
  buf.writeBigInt64LE(123456789n, 28);
  buf.writeBigInt64LE(4096n, 36);
  Buffer.from('Zlib').copy(buf, 64);

  const parsed = parsePakFooterBuffer(buf, 1024 * 1024 * 50);
  assert.equal(parsed.version, 9);
  assert.equal(parsed.encryptedIndex, false);
  assert.equal(parsed.indexOffset, 123456789);
  assert.equal(parsed.indexSize, 4096);
  assert.deepEqual(parsed.compression, ['Zlib']);
});

test('classifyAsset separates meshes from textures accurately', () => {
  assert.equal(classifyAsset('TBL/Content/Characters/Assets/AgKn_Plate/SKM_AgKn_Plate_Torso.uasset', 'characters'), true);
  assert.equal(classifyAsset('TBL/Content/Characters/Assets/AgKn_Plate/T_AgKn_Plate_Torso_C.uasset', 'characters'), false);
  assert.equal(classifyAsset('TBL/Content/Characters/Assets/AgKn_Plate/T_AgKn_Plate_Torso_C.uasset', 'textures'), true);
  assert.equal(classifyAsset('TBL/Content/Weapons/Polearm/Halberd/SM_Polearm_Halberd_T3.uasset', 'weapons'), true);
  assert.equal(classifyAsset('TBL/Content/Environments/Architecture/Citadel/City/Walls/SM_CIT_DividerWall02A.uasset', 'structures'), true);
});

test('sanitizeAssetPath rejects traversal and CLI flag injection', () => {
  assert.equal(sanitizeAssetPath('/TBL\\Content\\foo.uasset'), 'TBL/Content/foo.uasset');
  assert.throws(() => sanitizeAssetPath('../secret.uasset'), /Invalid asset path/);
  assert.throws(() => sanitizeAssetPath('-help'), /Invalid asset path/);
});

test('CLI help exits cleanly with v1.1.0 and maps command', () => {
  const out = execFileSync(process.execPath, ['src/cli.mjs', '--help'], { encoding: 'utf8' });
  assert.match(out, /ChivalryPorting v1\.1\.0/);
  assert.match(out, /chivalry-porting maps/);
});
