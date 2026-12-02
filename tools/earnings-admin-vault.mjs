#!/usr/bin/env node
// Build the earnings admin vault: one password that opens every rep's pay sheet.
// Reads JSON on stdin: { "admin": "<admin password>", "reps": [{ "id", "name", "password" }] }
// and writes earnings/keys/admin.json. Rep passwords are used only to unlock each rep's key here;
// the vault stores the unlocked keys sealed with the admin password. Re-run after adding a rep.
// Usage: node tools/earnings-admin-vault.mjs earnings/keys/admin.json < secrets.json
import { readFileSync, writeFileSync } from 'node:fs';
import { b64, unlockKey, sealWithPassword } from '../portal/crypto.js';

const [out] = process.argv.slice(2);
const input = JSON.parse(readFileSync(0, 'utf8'));
if (!out || !input.admin || !Array.isArray(input.reps)) {
  console.error('Usage: node tools/earnings-admin-vault.mjs earnings/keys/admin.json < {"admin":..., "reps":[{id,name,password}]}');
  process.exit(1);
}
const reps = [];
for (const r of input.reps) {
  const keys = JSON.parse(readFileSync(new URL(`../earnings/keys/${r.id}.json`, import.meta.url), 'utf8'));
  reps.push({ id: r.id, name: r.name, key: b64(await unlockKey(keys, r.password)) });
}
writeFileSync(out, JSON.stringify(await sealWithPassword(input.admin, { reps }), null, 2) + '\n');
console.log(`Wrote ${out} with ${reps.length} reps`);
