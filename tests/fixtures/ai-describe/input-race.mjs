// Simulate a competing output file appearing after the directory check.
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join, resolve } from 'node:path';
const mkdir = fs.mkdir;
fs.mkdir = async (path, options) => {
  const result = await mkdir(path, options);
  if (resolve(path) === resolve(process.env.TEST_RACE_OUT) && process.env.TEST_RACE_NAME)
    await fs.writeFile(join(path, process.env.TEST_RACE_NAME), 'racing sentinel', { flag: 'wx' });
  return result;
};
// Inject failures after both exclusive acquisitions, without timers or external calls.
const open = fs.open;
let inputHandle;
fs.open = async (path, flags) => {
  const handle = await open(path, flags);
  if (resolve(path) === resolve(join(process.env.TEST_RACE_OUT, 'ai-input.json'))) inputHandle = handle;
  if (resolve(path) === resolve(join(process.env.TEST_RACE_OUT, 'input-provenance.json'))) {
    const mode = process.env.TEST_FAILURE;
    const close = handle.close.bind(handle);
    if (mode === 'close') handle.close = async () => { await close(); throw new Error('injected close failure'); };
    else if (mode) handle.writeFile = async () => {
      await fs.writeFile(join(process.env.TEST_RACE_OUT, 'unrelated.bin'), 'other process', { flag: 'wx' });
      const input = join(process.env.TEST_RACE_OUT, 'ai-input.json');
      if (mode === 'replace' || mode === 'link') {
        if (mode === 'link') await inputHandle.close();
        await fs.rename(input, join(process.env.TEST_RACE_OUT, '..', 'displaced-owned.json'));
        if (mode === 'replace') await fs.writeFile(input, 'replacement sentinel', { flag: 'wx' });
        else {
          const target = join(process.env.TEST_RACE_OUT, '..', 'external');
          await mkdir(target);
          await fs.writeFile(join(target, 'external.bin'), 'external sentinel', { flag: 'wx' });
          await fs.symlink(target, input, 'junction');
        }
      }
      throw new Error('injected write failure');
    };
  }
  return handle;
};
const lstat = fs.lstat;
fs.lstat = async (path, options) => {
  const stat = await lstat(path, options);
  if (process.env.TEST_FAILURE === 'unknown' && resolve(path) === resolve(join(process.env.TEST_RACE_OUT, 'ai-input.json'))) stat.ino = 0n;
  return stat;
};
syncBuiltinESMExports();
