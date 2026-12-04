import fs from 'node:fs';

const manifestPath = process.argv[2];
if (!manifestPath) throw new Error('Uso: node scripts/rollback-ota-manifest.mjs <ota-manifest.json>');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const target = manifest.previousBundleId || manifest.history?.[0]?.bundleId;
if (!target) throw new Error('Nenhum bundle anterior disponível');
console.log(`Rollback OTA preparado para: ${target}`);
