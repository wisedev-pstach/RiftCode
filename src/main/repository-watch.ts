import { stat } from "node:fs/promises";
import { join } from "node:path";

interface FileMark {
  mtimeMs: number;
  size: number;
}

export interface ModificationFilter {
  /** A repository load starts now: anything modified earlier is already part of what it reads. */
  loadStarted(at?: number): void;
  /** Keep the watcher paths that were really modified. `renamed` marks created, deleted or replaced entries. */
  modified(events: ReadonlyMap<string, boolean>): Promise<string[]>;
}

const MAX_TRACKED = 20_000;
const MAX_BATCH = 3_000;
const CLOCK_MARGIN_MS = 2_000;

/**
 * Windows reports a file as changed when it is merely read: NTFS updates the last-access time and
 * the directory watcher subscribes to that. Reading a few hundred files (a Context scan, an
 * analysis, an IDE index) then looks like a few hundred edits. This filter drops those reports by
 * checking what a real edit always moves: the modification time or the size.
 *
 * Only content checks are relaxed. Creations, deletions and replacements arrive as renames and are
 * always kept, as is anything that cannot be inspected.
 */
export function createModificationFilter(root: string, platform: NodeJS.Platform = process.platform): ModificationFilter {
  const marks = new Map<string, FileMark>();
  let baseline = Date.now();

  return {
    loadStarted(at = Date.now()) {
      baseline = at;
    },
    async modified(events) {
      const paths = [...events.keys()];
      // Other platforms report content changes only, so there is nothing to second-guess.
      if (platform !== "win32" || paths.length > MAX_BATCH) return paths;
      const kept: string[] = [];
      await Promise.all(paths.map(async (path) => {
        if (!path || events.get(path)) { kept.push(path); marks.delete(path); return; }
        try {
          const current = await stat(join(root, path));
          // A directory's own change event only mirrors its entries, which report themselves.
          if (current.isDirectory()) return;
          const previous = marks.get(path);
          const changed = previous
            ? previous.mtimeMs !== current.mtimeMs || previous.size !== current.size
            : current.mtimeMs >= baseline - CLOCK_MARGIN_MS;
          if (marks.size >= MAX_TRACKED) marks.clear();
          marks.set(path, { mtimeMs: current.mtimeMs, size: current.size });
          if (changed) kept.push(path);
        } catch {
          marks.delete(path);
          kept.push(path);
        }
      }));
      // Preserve the order the watcher reported.
      const keep = new Set(kept);
      return paths.filter((path) => keep.has(path));
    }
  };
}
