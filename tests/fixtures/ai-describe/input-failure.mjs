// Isolated ordinary operation failures: no competing writers or target mutation.
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { basename, dirname } from 'node:path';

const open = fs.open;
fs.open = async (path, flags) => {
  const handle = await open(path, flags);
  if (basename(dirname(path)).startsWith('.build-input-')) {
    if (process.env.TEST_OUTPUT_FAILURE === 'write') handle.writeFile = async () => { throw new Error('ordinary write failure'); };
    if (process.env.TEST_OUTPUT_FAILURE === 'close') {
      const close = handle.close.bind(handle);
      handle.close = async () => { await close(); throw new Error('ordinary close failure'); };
    }
  }
  return handle;
};
const rename = fs.rename;
fs.rename = async (source, target) => {
  if (basename(source).startsWith('.build-input-') && process.env.TEST_OUTPUT_FAILURE === 'rename')
    throw new Error('ordinary rename failure');
  return rename(source, target);
};
syncBuiltinESMExports();
