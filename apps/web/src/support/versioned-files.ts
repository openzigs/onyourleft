// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Where the files that keep their names are, in this build** — #5059, ADR
 * 0123 D-6.
 *
 * Vite names a chunk by its contents, so a page of an old version asks for a
 * name no later version can answer with other bytes. The realistic world, its
 * texture transcoder and the pose model are fetched by fixed names and are not
 * precached: on a web host, a page opened before a release would be served the
 * NEXT release's file under the name it knows.
 *
 * So the browser copy (`tools/web-app/web-app-build.ts`) puts each of those
 * sets in a directory named by a digest of what is in it, and tells the page
 * its name through the two values read here. In every other build neither is
 * set, and both functions answer the directory the files have always been in.
 */

import { POSE_DIRECTORY } from '../camera/pose-files';

/** The realistic set's directory. Kept here too, so `transcoder-files.ts` can stay import-free. */
const REALISTIC = 'realistic/';

/** `directory`, or `directory` moved under the digest a browser copy names it by. */
export function versionedDirectory(directory: string, root: string, moved?: string): string {
  return moved === undefined || moved === ''
    ? directory
    : `${moved}${directory.slice(root.length)}`;
}

/** Where this build serves a directory of the realistic set from. */
export function realisticDirectory(directory: string): string {
  return versionedDirectory(
    directory,
    REALISTIC,
    import.meta.env.VITE_OYL_REALISTIC_DIRECTORY as string | undefined,
  );
}

/** Where this build serves the pose model and its runtime from. */
export function poseDirectory(): string {
  return versionedDirectory(
    POSE_DIRECTORY,
    POSE_DIRECTORY,
    import.meta.env.VITE_OYL_POSE_DIRECTORY as string | undefined,
  );
}
