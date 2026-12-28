import {randomUUID} from 'node:crypto';
import {open, rename, unlink} from 'node:fs/promises';
import {basename, dirname, join} from 'node:path';

// A failed render never truncates the caller's previous PDF.
export async function publish(path, bytes) {
  const temporary = join(dirname(path), '.' + basename(path) + '.' + randomUUID());
  const file = await open(temporary, 'wx', 0o600);
  try {
    try { await file.writeFile(bytes); } finally { await file.close(); }
    await rename(temporary, path);
  } catch (cause) {
    try { await unlink(temporary); } catch (error) {
      throw new AggregateError([cause, error], 'Could not save or clean up PDF');
    }
    throw cause;
  }
}
