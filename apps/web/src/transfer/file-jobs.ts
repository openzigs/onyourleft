// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Files' jobs — #3648, epic #3640.
 *
 * Files (`#/transfer`) was one page holding four unrelated jobs, with the
 * erase's long lists beside the import. It is now a list of these jobs beside
 * the chosen one, on the list–detail layout Settings uses (#3642,
 * `shell/ListDetail.tsx`): each job is a selection of the SAME route,
 * `#/transfer/selected/<id>`, so #666's "every sentence still renders on the
 * same route" holds without a new ruling.
 *
 * Its own module, importing nothing, so that `shell/routes.ts` can name a
 * job's address (`hrefForFileJob`) without its import graph reaching the
 * panels — `views/settings/group-ids.ts`' reason.
 *
 * ⚠️ **Each job's label is its row's name AND its `h2`**, and the labels are
 * the words `docs/privacy-policy.md` and `docs/delete-your-account.md` name
 * after "Files →". The labels and the lines are DRAFT wording awaiting the
 * owner's approval.
 */

/** The jobs' ids, in the list's order. Each is its address's last segment. */
export const FILE_JOB_IDS = ['import', 'export', 'everything', 'erase'] as const;

export type FileJobId = (typeof FILE_JOB_IDS)[number];

/** One job of Files. */
export interface FileJob {
  readonly id: FileJobId;
  /** The row's name and the job's `h2`. */
  readonly label: string;
  /** The row's one line, which describes its link. */
  readonly line: string;
}

/** #3648's table. ⚠️ Labels and lines are draft wording for the owner. */
export const FILE_JOBS: readonly FileJob[] = [
  { id: 'import', label: 'Import', line: 'Bring rides in from FIT, GPX or TCX files.' },
  { id: 'export', label: 'Export a ride', line: 'One ride as a FIT, GPX or TCX file.' },
  {
    id: 'everything',
    label: 'Take everything with you',
    line: 'Every ride and your account, in one archive.',
  },
  {
    id: 'erase',
    label: 'Erase this device',
    line: 'Remove everything this device holds about you.',
  },
];

/** The job an address names, or `undefined` for an id that is no job. */
export function fileJob(id: string): FileJob | undefined {
  return FILE_JOBS.find((job) => job.id === id);
}

/** The list pane's heading, and so its region's name. */
export const FILE_JOBS_LABEL = 'File jobs';

/** The one-pane back link, and the "not found" job's way back. */
export const ALL_FILE_JOBS_TEXT = 'All file jobs';

/** What an address naming no job says. */
export const NO_FILE_JOB_TEXT = 'There is no file job at this address.';
