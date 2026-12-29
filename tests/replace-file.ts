import fs from 'node:fs';

/** Overwrites `file` and puts its old modified time back, as `cp -p` can. */
export function replaceKeepingTime(file: string, body: string | Buffer) {
  const { atimeMs, mtimeMs, ctimeMs } = fs.statSync(file);
  // Change times move in steps of a few ms on some kernels.
  while (fs.statSync(file).ctimeMs === ctimeMs) {
    fs.writeFileSync(file, body);
    fs.utimesSync(file, atimeMs / 1000, mtimeMs / 1000);
  }
}
