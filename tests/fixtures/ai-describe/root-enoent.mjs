// Only the explicitly selected filesystem root is substituted; all other I/O is native.
import fs from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { resolve } from 'node:path';

export const original = Object.assign(new Error('fixture root original ENOENT'), { code: 'ENOENT' });
export const queries = [];
const nativeRealpath = fs.realpath;
fs.realpath = async path => {
  if (resolve(path) === resolve(process.env.TEST_MISSING_ROOT)) {
    queries.push(resolve(path));
    if (queries.length === 1) throw original;
    throw Object.assign(new Error('fixture root queried twice'), { code: 'ERECURSED' });
  }
  return nativeRealpath(path);
};
syncBuiltinESMExports();
process.on('exit', () => writeFileSync(process.env.TEST_ROOT_RECORD, JSON.stringify({ queries })));
