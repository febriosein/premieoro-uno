import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Safely deletes a file if it exists without throwing on ENOENT.
 */
export async function safeUnlink(filePath: string | undefined | null): Promise<void> {
  if (!filePath) return;
  try {
    await fs.unlink(filePath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT') {
      console.warn(`[cleanup] Failed to unlink ${filePath}:`, err);
    }
  }
}

/**
 * Recursively removes a directory and all files inside it if it exists.
 */
export async function safeRemoveDir(dirPath: string | undefined | null): Promise<void> {
  if (!dirPath) return;
  try {
    // Retries cover Windows EBUSY/EPERM while a just-killed FFmpeg releases its handles
    await fs.rm(dirPath, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
  } catch (err) {
    console.warn(`[cleanup] Failed to remove dir ${dirPath}:`, err);
  }
}

/**
 * Removes FFmpeg 2-pass temporary log files matching a job's passlog prefix.
 */
export async function cleanupPassLogs(passLogPrefix: string): Promise<void> {
  const dir = path.dirname(passLogPrefix);
  const base = path.basename(passLogPrefix);
  try {
    const entries = await fs.readdir(dir);
    await Promise.all(
      entries
        .filter((name) => name.startsWith(base))
        .map((name) => safeUnlink(path.join(dir, name)))
    );
  } catch {
    // Directory may already be removed
  }
}
