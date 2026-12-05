// Simulate a competing output file appearing after the directory check.
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join, resolve } from 'node:path';
const mkdir = fs.mkdir;
fs.mkdir = async (path, options) => {
  const result = await mkdir(path, options);
  if (resolve(path) === resolve(process.env.TEST_RACE_OUT))
    await fs.writeFile(join(path, 'ai-input.json'), 'racing sentinel', { flag: 'wx' });
  return result;
};
syncBuiltinESMExports();
