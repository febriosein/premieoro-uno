import { ZipArchive } from 'archiver';
import fs from 'node:fs';
import type { Writable } from 'node:stream';

export interface ZipEntryItem {
  filePath: string;
  archiveName: string;
}

/**
 * Bundles multiple files into a ZIP archive at outputZipPath (STORE mode for already-compressed media).
 */
export async function createZipArchive(
  entries: ZipEntryItem[],
  outputZipPath: string
): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const output = fs.createWriteStream(outputZipPath);
    const archive = new ZipArchive({ store: true });

    output.on('close', () => resolve(archive.pointer()));
    output.on('error', reject);
    archive.on('error', reject);

    archive.pipe(output);
    for (const item of entries) {
      if (fs.existsSync(item.filePath)) {
        archive.file(item.filePath, { name: item.archiveName });
      }
    }
    void archive.finalize();
  });
}

/**
 * Streams a ZIP archive of multiple files directly to an HTTP response stream.
 */
export function streamZipToResponse(entries: ZipEntryItem[], target: Writable): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const archive = new ZipArchive({ store: true });
    archive.on('error', reject);
    target.on('close', () => resolve());
    target.on('finish', () => resolve());
    archive.pipe(target);

    for (const item of entries) {
      if (fs.existsSync(item.filePath)) {
        archive.file(item.filePath, { name: item.archiveName });
      }
    }
    void archive.finalize();
  });
}
