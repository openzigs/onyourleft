// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The import and export screen — the migration path in and the exit door out.
 *
 * ## Two rules this screen is bound by, both from ADR 0009
 *
 * **R5**: file transfer is the *entire* interoperability surface of this
 * project. There is no "connect your account" control here and there will not
 * be one, because there is nothing to connect to — this project integrates with
 * no platform's API. The page says so and links to the ADR that explains why,
 * so the reasoning lives somewhere a link can point at rather than being
 * improvised in a support thread.
 *
 * **R3**, the nominative fair-use template, which is a template and not a
 * wording preference: the plain word mark in the body typeface, only as much as
 * is needed, nothing implying an integration that does not exist, and the
 * non-affiliation sentence in the wording `README.md` already carries. The two
 * strings ADR 0009 approves verbatim *for this issue* are used verbatim below
 * and nowhere else. **No logo, no stylisation, no brand colour** — this file
 * introduces no image and no colour of its own, which is what makes L1
 * checkable by reading the diff.
 *
 * ## Why there is no control at all when there is no port
 *
 * #48's first criterion rejects a control that looks like the way in and cannot
 * work, *"even if the button is disabled"*. Fingerprinting a file needs
 * `crypto.subtle`, which does not exist outside a secure context, so on that
 * path `main.tsx` builds no port and this screen renders an explanation instead
 * of a file picker.
 *
 * ## Since #3648, a list of four jobs
 *
 * The screen was one page of four unrelated jobs, with the erase's long lists
 * and its button beside the import. It is now a list of the jobs in
 * `file-jobs.ts` beside the chosen one, on the list–detail layout Settings
 * uses (`shell/ListDetail.tsx`): each job is a selection of this same route,
 * `#/transfer/selected/<job>`, and each panel moved into its job unchanged.
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type JSX,
  type ReactNode,
} from 'react';

import {
  riderChoiceOf,
  StoreConflictError,
  type ActivityId,
  type ActivitySummary,
  type BicyclePaint,
  type KitColour,
  type RiderBody,
  type UnitSystem,
} from '@onyourleft/store';
import type { Kilograms } from '@onyourleft/domain';

import { Button } from '../design/Button';
import { ChartSlot } from '../design/ChartSlot';
import { FileDrop, FilePicker } from '../design/FileDrop';
import { KeptVisible } from '../design/KeptVisible';
import { SectionHeading } from '../design/SectionHelp';
import { StatusMessage, statusSurfaceClass, type StatusTone } from '../design/StatusMessage';
import { rideTitle } from '../library/ride-title';
import { formatTimeOfDay } from '../format';
import { useUnits } from '../units/context';
import { formatDistance, measurementText, shownDistance } from '../units/format';

import { ActivityExportError, exportActivity, lossyChannelNames } from './export-activity';
import type { ActivityFileFormat } from './file-format';
import { heldInCopy, holdsAnything, isInCopy, recordingsToSave, stillHolds } from './held';
import {
  FAILURE_SENTENCE,
  faultSentences,
  importActivityFiles,
  type ImportOutcome,
  type ImportProgress,
  type ImportSource,
} from './import-batch';
import { openingCompressed } from './compressed-file';
import { exportArchive } from './export-archive';
import {
  failureOf,
  OLDER_FILE_TEXT,
  saidOf,
  trySave,
  UNCHECKED_TEXT,
  type SaveSaid,
} from './save-file';
import { SaveMessage } from './SaveMessage';
import type { TransferPort } from './store-port';
import {
  MANIFEST_FILE_NAME,
  exportEverything,
  type AccountExportCursor,
  type AccountExportProgress,
  type AccountExportReport,
} from './export-everything';
import { FILES_IMPORT_MEANS } from '../routes/two-importers';
import { ListDetail, SELECTED_HEADING_ID, useTwoPanes } from '../shell/ListDetail';
import { hrefFor, hrefForFileJob, routeById } from '../shell/routes';
import { platformCapacitor, shellKind } from '../support/capacitor';
import { fileOnlyAccept } from '../support/file-accept';
import {
  ALL_FILE_JOBS_TEXT,
  FILE_JOBS,
  FILE_JOBS_LABEL,
  NO_FILE_JOB_TEXT,
  fileJob,
  type FileJob,
  type FileJobId,
} from './file-jobs';
import { courseOffers, routeFromImportedFile, type CourseOffer } from './route-from-import';
import {
  ERASE_CANNOT_REACH,
  eraseCannotReach,
  ERASE_CONFIRMATION,
  ERASE_COPY_SETTLED_LABEL,
  COPY_NOT_CONFIRMED_TEXT,
  ERASE_NO_COPY_TEXT,
  ERASE_IN_THE_COPY_TEXT,
  ERASE_NOT_IN_THE_COPY,
  ERASE_NOT_IN_THE_COPY_LEAD,
  ERASE_NOT_IN_THE_COPY_TEXT,
  ERASE_REFUSAL_TEXT,
  ERASE_REMOVES,
  eraseCopySavedText,
  eraseDecision,
  eraseDevice,
  eraseSentence,
  recordingsNotInCopyText,
  type CopyState,
  type EraseRefusal,
} from './erase-device';

/**
 * The sentences of each of Files' jobs that are never tucked behind a
 * section's ⓘ — #666: that an erase takes everything and what it cannot reach
 * (#35, ADR 0014 D-7), that the signing key cannot come back, and that an
 * export and the whole-account archive carry the REAL track and the privacy
 * zones (ADR 0004). `a11y/kept-visible.a11y.test.tsx` opens each job, over a
 * store holding one ride — the export's own sentence renders only beside a
 * ride — and holds each job's sentences in THAT job (#3648).
 */
export const FILE_JOB_KEPT_VISIBLE: Readonly<Record<FileJobId, readonly string[]>> = {
  // ADR 0009 R3, and #1013: whose names Strava and Zwift are is said where the
  // names are used, so it is kept on the screen rather than in a section's help.
  import: [
    'Imports activity files exported from Strava.',
    'On Your Left is not affiliated with, endorsed by, or derived from Strava or Zwift.',
  ],
  export: [
    'An exported file carries your real track — the ride as it was recorded, with nothing removed.',
    'Privacy zones exist for what gets published, and this is your own copy of your own data.',
  ],
  // #1013: what the archive carries — what leaves the device in it.
  everything: [
    'One file per ride plus',
    'which carries your thresholds, privacy zones, routes, workouts and the public half of this device’s signing key.',
    'The archive holds your real tracks and the centres of your privacy zones.',
    'That is why it deserves the same care as the rides themselves.',
    'Your private key is never written to any of it.',
  ],
  erase: [
    // ⚠️ Not `ERASE_REMOVES` since #1026: the itemised list of what goes is
    // behind the erase job's ⓘ, where its nineteen lines made the panel
    // 1822 px tall in a third of a landscape tablet. That an erase removes
    // EVERYTHING, and what it cannot reach, stay here.
    ...ERASE_CANNOT_REACH,
    'This removes everything this device holds about you.',
    'When this finishes, it is finished on this device only.',
    'What this cannot reach:',
    'Erasing the signing key cannot be undone, and it cannot be recreated.',
    'Rides you have already exported go on verifying forever, but after this the device signs as a new identity.',
  ],
};

/** Every job's kept sentences together — the screen's, under the name it has always had. */
export const FILES_KEPT_VISIBLE: readonly string[] = FILE_JOBS.flatMap(
  (job) => FILE_JOB_KEPT_VISIBLE[job.id],
);

/** The attributes that make a job's heading the one choosing it focuses. */
type HeadingFocus = { readonly id: string; readonly tabIndex: -1 } | Record<string, never>;

/**
 * The heading of the section the erase button is in — #1026, which split the
 * erase panel in two: what it removes and cannot reach, then this.
 */
export const ERASE_CONFIRM_HEADING = 'Confirm the erase';

/** The ADR that explains why import is a file rather than a connection. */
const CLEAN_ROOM_ADR =
  'https://github.com/openzigs/onyourleft/blob/main/docs/adr/0009-clean-room-posture.md';

/** Every format offered for export, with the word a chooser shows. */
const FORMATS: readonly { readonly value: ActivityFileFormat; readonly label: string }[] = [
  { value: 'fit', label: 'FIT — keeps the most' },
  { value: 'gpx', label: 'GPX 1.1' },
  { value: 'tcx', label: 'TCX v2' },
];

/**
 * What turns a file input into a directory input.
 *
 * @see the second input in {@link ImportPanel} for why it is spread rather
 * than written inline.
 */
const DIRECTORY_PICKER: Readonly<Record<string, string>> = { webkitdirectory: '' };

const OUTCOME_WORD: Readonly<Record<ImportOutcome['kind'], string>> = {
  imported: 'Imported',
  duplicate: 'Already here',
  failed: 'Not imported',
  cancelled: 'Cancelled',
};

export interface TransferViewProps {
  /** `undefined` where this browser cannot do it — see the module note. */
  readonly port?: TransferPort | undefined;
  /**
   * The chosen job's id, from `#/transfer/selected/<job>` (#3648), or
   * `undefined` for the list. An id that is no job says so.
   */
  readonly selection?: string | undefined;
  /**
   * The address's query (`shell/routes.ts` §`RouteMatch.query`) — #4009:
   * `ride=<id>` opens *Export a ride* on that ride, which is how the ride's
   * own page's *Export* arrives here (§`hrefForRideExport`).
   */
  readonly query?: string | undefined;
  /**
   * Told what the unit preference has become after an erase (#238).
   *
   * ⚠️ **An erase resets it.** The preference is athlete data — ADR 0020 D-2
   * puts it on the athlete row so it travels with the account export — so
   * `deleteAthlete` takes it with everything else, and the row put back
   * afterwards is what decides what it becomes. Without this callback the
   * screens go on rendering the old choice until the next reload, which is the
   * same disagreement between the disk and the UI that
   * `views/SettingsView.tsx` refuses in the other direction.
   *
   * `undefined` means the recreated row names no preference, which is what
   * `local-athlete.ts` §`localAthleteRecord` builds today. The default is
   * substituted by the shell, in the one place that substitutes it.
   */
  readonly onUnitsReset?: ((units: UnitSystem | undefined) => void) | undefined;
  /**
   * Told what the rider's recorded mass has become after an erase (#325).
   *
   * {@link onUnitsReset}'s argument, one field along and with a sharper
   * consequence: the mass is not a display preference, it is an input to the
   * physics, so a shell that went on holding the erased value would ride the
   * next route at the weight of an athlete who no longer exists on this device.
   *
   * `undefined` means the recreated row carries no mass, which is what
   * `local-athlete.ts` §`localAthleteRecord` builds today — and it is passed on
   * as `undefined` rather than as a default, because the one place a default is
   * substituted is `athlete/mass.ts`.
   */
  readonly onMassReset?: ((mass: Kilograms | undefined) => void) | undefined;
  /**
   * Told what the rider's kit colour has become after an erase (#623), for
   * {@link onMassReset}'s reason: `undefined` is what the recreated row
   * carries, and the one place it becomes the house kit is `game/bicycle.ts`
   * §`riderKitFor`.
   */
  readonly onKitColourReset?: ((kitColour: KitColour | undefined) => void) | undefined;
  /** The same for the bicycle's paint (#5046): what the recreated row carries. */
  readonly onBicyclePaintReset?: ((paint: BicyclePaint | undefined) => void) | undefined;
  /** The same for which rider is drawn (#2839): what the recreated row carries. */
  readonly onRiderBodyReset?: ((riderBody: RiderBody | undefined) => void) | undefined;
}

export function TransferView({
  port,
  selection,
  query,
  onUnitsReset,
  onMassReset,
  onKitColourReset,
  onBicyclePaintReset,
  onRiderBodyReset,
}: TransferViewProps): JSX.Element {
  /**
   * Bumped whenever the import panel has written to the store.
   *
   * The panels are siblings over one database — one writes it, the others
   * read it — and a sibling's state change is not a re-render. Without this
   * counter the export panel's `useEffect` has nothing to depend on that
   * changes, so a rider who imports a ride is told, on the same screen, that
   * there is nothing on this device to export. That is docs/agents/quality-gate.md §5's "a write
   * that reports success while the read cannot see it", one layer above the
   * store: the ride is on disk and the panel next to it is describing the
   * device as empty.
   *
   * A counter rather than passing the imported rides down: the export panel
   * lists what the *store* holds, and it must keep doing so after a #50 ride
   * list or a recording writes one too. What the import batch happens to
   * return is not the same question.
   */
  const [storeRevision, setStoreRevision] = useState(0);
  const storeChanged = useCallback(() => {
    setStoreRevision((previous) => previous + 1);
  }, []);
  // #5068: what *Erase this device* may rest on. A ride written since is not in
  // the copy, so the store changing forgets it.
  const [archive, setArchive] = useState<ArchiveState>(NO_ARCHIVE);
  const [importing, setImporting] = useState(false);
  useEffect(() => {
    setArchive((known) => ({ ...known, saved: undefined }));
  }, [storeRevision]);
  const two = useTwoPanes();
  const route = routeById('transfer');
  // At two panes with nothing chosen, Import is beside the list (#3648).
  const shownId = selection ?? (two ? FILE_JOBS[0]?.id : undefined);
  const shown = shownId === undefined ? undefined : fileJob(shownId);

  /*
   * #3648: the jobs whose state must survive a look at another job — an
   * import in progress and its per-file report, and a running "export
   * everything" with its cursor — stay MOUNTED once opened, `hidden` while
   * another job is chosen, as `ListDetail` keeps its own panes. Every other
   * job is mounted only while it is chosen, so the erase's button and its
   * confirmation box are in the document on the Erase job and nowhere else.
   * Remembered as state set while rendering, React's pattern for state
   * derived from a prop.
   */
  const [opened, setOpened] = useState<readonly FileJobId[]>([]);
  if (shown !== undefined && KEPT_MOUNTED.includes(shown.id) && !opened.includes(shown.id)) {
    setOpened([...opened, shown.id]);
  }
  const mountedJobs = FILE_JOBS.filter(
    (job) => job.id === shown?.id || (KEPT_MOUNTED.includes(job.id) && opened.includes(job.id)),
  );

  const list = (
    <ul className="oyl-pane-list oyl-file-jobs">
      {FILE_JOBS.map((job) => (
        <li key={job.id} className="oyl-pane-list__item">
          <a
            href={hrefForFileJob(job.id)}
            data-oyl-select={job.id}
            aria-current={job.id === shown?.id ? 'true' : undefined}
            aria-describedby={`oyl-file-job-${job.id}`}
          >
            {job.label}
          </a>
          <p id={`oyl-file-job-${job.id}`} className="oyl-muted tw:mb-0">
            {job.line}
          </p>
        </li>
      ))}
    </ul>
  );

  const jobs = mountedJobs.map((job) => {
    const chosen = job.id === shown?.id;
    return (
      <div key={job.id} data-oyl-file-job={job.id} hidden={!chosen}>
        <FileJobBody
          job={job}
          chosen={chosen}
          port={port}
          storeRevision={storeRevision}
          onStoreChanged={storeChanged}
          archive={archive}
          onArchive={setArchive}
          importing={importing}
          onImporting={setImporting}
          query={query}
          {...(onUnitsReset === undefined ? {} : { onUnitsReset })}
          {...(onMassReset === undefined ? {} : { onMassReset })}
          {...(onKitColourReset === undefined ? {} : { onKitColourReset })}
          {...(onBicyclePaintReset === undefined ? {} : { onBicyclePaintReset })}
          {...(onRiderBodyReset === undefined ? {} : { onRiderBodyReset })}
        />
      </div>
    );
  });

  const detail =
    shownId !== undefined && shown === undefined ? (
      <>
        {/* The shape of every list–detail route's "not found": a heading that
            ends "not found", then what it means. A job kept mounted is still
            here, hidden, so an import running behind it goes on. */}
        <div className="oyl-selected">
          <h2 id={SELECTED_HEADING_ID} tabIndex={-1}>
            {NO_FILE_JOB_HEADING}
          </h2>
          <p>
            {NO_FILE_JOB_TEXT}
            {/* At one pane the layout's own back link above the heading says
                the same words and goes to the same place. */}
            {two ? (
              <>
                {' '}
                <a href={hrefFor(route)}>{ALL_FILE_JOBS_TEXT}</a>
              </>
            ) : null}
          </p>
        </div>
        {jobs}
      </>
    ) : (
      jobs
    );

  return (
    <ListDetail
      route={route}
      selection={selection}
      listLabel={FILE_JOBS_LABEL}
      detailLabel={shown?.label ?? 'File job'}
      backLabel={ALL_FILE_JOBS_TEXT}
      detailWithoutSelection={false}
      list={list}
      detail={detail}
    />
  );
}

/**
 * What this page knows of *Export everything* in the apps — #5068. In a browser
 * it never changes: a page is not told whether a download was saved.
 */
interface ArchiveState {
  /** Its file is being made, or the save screen is open for it. */
  readonly running: boolean;
  /**
   * When the system said that a copy of all that `held.ts` compares was
   * written, and what is in it. Erase asks the device again before it believes this.
   */
  readonly saved?: { readonly at: Date; readonly carried: ReadonlySet<string> } | undefined;
}

const NO_ARCHIVE: ArchiveState = { running: false };

/** The jobs kept mounted once opened — #3648. @see TransferView */
const KEPT_MOUNTED: readonly FileJobId[] = ['import', 'everything'];

/** What an address naming no job is headed. Draft wording. */
export const NO_FILE_JOB_HEADING = 'File job not found';

/**
 * One job: its `h2`, carrying {@link SELECTED_HEADING_ID} while it is the one
 * chosen so that choosing it moves focus there (`ListDetail`), and its panel,
 * moved unchanged from the page of sections it was before #3648.
 */
function FileJobBody({
  job,
  chosen,
  port,
  storeRevision,
  onStoreChanged,
  archive,
  onArchive,
  importing,
  onImporting,
  query,
  onUnitsReset,
  onMassReset,
  onKitColourReset,
  onBicyclePaintReset,
  onRiderBodyReset,
}: Omit<TransferViewProps, 'selection'> & {
  readonly job: FileJob;
  readonly chosen: boolean;
  readonly storeRevision: number;
  readonly onStoreChanged: () => void;
  readonly archive: ArchiveState;
  readonly onArchive: (archive: ArchiveState) => void;
  readonly importing: boolean;
  readonly onImporting: (importing: boolean) => void;
}): JSX.Element {
  const focusable: HeadingFocus = chosen ? { id: SELECTED_HEADING_ID, tabIndex: -1 } : {};
  const heading = <h2 {...focusable}>{job.label}</h2>;
  switch (job.id) {
    case 'import':
      return (
        <>
          {/* #1031: how a batch is read, and where a route goes instead, are the
            job's help, behind its ⓘ — offered only where there is an import
            control for it to explain. */}
          {port === undefined ? (
            heading
          ) : (
            <SectionHeading level={2} {...focusable} help={<ImportHelp />}>
              {job.label}
            </SectionHeading>
          )}
          {port === undefined ? (
            <StatusMessage tone="danger">
              Importing a file needs Web Crypto to fingerprint it, and this browser does not offer
              it here — that is usually because the page was opened from a file rather than served
              over
              <span> </span>
              <code>https</code>. There is no import control on this page rather than one that
              cannot work.
            </StatusMessage>
          ) : (
            <ImportPanel port={port} onStoreChanged={onStoreChanged} onRunning={onImporting} />
          )}
          <WhyAFile />
        </>
      );
    case 'export':
      return (
        <>
          {heading}
          {port === undefined ? (
            <p className="oyl-muted">
              Exporting needs the same local store the import does, so it is unavailable here too.
            </p>
          ) : (
            <ExportPanel
              port={port}
              storeRevision={storeRevision}
              asked={new URLSearchParams(query ?? '').get('ride') ?? undefined}
            />
          )}
        </>
      );
    case 'everything':
      return (
        <>
          {heading}
          {port === undefined ? (
            <p className="oyl-muted">
              This needs the same local store the import does, so it is unavailable here too.
            </p>
          ) : (
            <TakeEverythingPanel port={port} storeRevision={storeRevision} onArchive={onArchive} />
          )}
        </>
      );
    case 'erase':
      return port === undefined ? (
        <>
          {heading}
          <p className="oyl-muted">
            This needs the same local store the import does, so it is unavailable here too.
          </p>
        </>
      ) : (
        <ErasePanel
          port={port}
          archive={archive}
          onArchive={onArchive}
          importing={importing}
          focusable={focusable}
          {...(onUnitsReset === undefined ? {} : { onUnitsReset })}
          {...(onMassReset === undefined ? {} : { onMassReset })}
          {...(onKitColourReset === undefined ? {} : { onKitColourReset })}
          {...(onBicyclePaintReset === undefined ? {} : { onBicyclePaintReset })}
          {...(onRiderBodyReset === undefined ? {} : { onRiderBodyReset })}
          onStoreChanged={onStoreChanged}
        />
      );
  }
}

/**
 * "Why this is a file and not a connection", at the end of the Import job
 * since #3648 — where the claim is made. #3648 asked for it in the route's own
 * help, beside the title; `design/ScreenHelp.tsx` draws that help from plain
 * strings (`RouteDefinition.help`) and cannot hold the ADR's link, so it keeps
 * its heading and its ⓘ here, as the issue's fallback says.
 */
function WhyAFile(): JSX.Element {
  return (
    <div>
      {/* #1013: the reasoning is the section's help. The statement that this app
        is not Strava's or Zwift's stays on the screen (ADR 0009 R3): a name
        another company owns is used here, and saying whose it is is the
        condition of using it. */}
      <SectionHeading
        level={3}
        help={
          <p>
            This project integrates with no other platform&rsquo;s API. Moving rides in and out is
            something you do with files, which needs no account, no paid tier and nobody&rsquo;s
            permission. The reasoning is recorded in{' '}
            <a href={CLEAN_ROOM_ADR}>ADR 0009, the clean-room posture</a>.
          </p>
        }
      >
        Why this is a file and not a connection
      </SectionHeading>
      <KeptVisible>
        <p>
          Imports activity files exported from Strava. On Your Left is not affiliated with, endorsed
          by, or derived from Strava or Zwift.
        </p>
      </KeptVisible>
    </div>
  );
}

/** The file picker, the run, the progress and the report. */
function ImportPanel({
  port,
  onStoreChanged,
  onRunning,
}: {
  readonly port: TransferPort;
  /** Called once a run has written at least one ride. @see TransferView */
  readonly onStoreChanged: () => void;
  /** Told when a run starts and when it ends, for *Erase* — #5068. */
  readonly onRunning: (running: boolean) => void;
}): JSX.Element {
  const [chosen, setChosen] = useState<readonly ImportSource[]>([]);
  const [progress, setProgress] = useState<ImportProgress | undefined>(undefined);
  const [outcomes, setOutcomes] = useState<readonly ImportOutcome[]>([]);
  const [running, setRunning] = useState(false);
  const cancellation = useRef<AbortController | undefined>(undefined);

  // Abort on unmount, so navigating away from a three-hundred-file import stops
  // it rather than leaving it writing to IndexedDB behind a page nobody is
  // looking at. What is already imported stays imported, which is the same
  // contract the Cancel button has.
  useEffect(() => () => cancellation.current?.abort(), []);

  // Two pickers, one selection (#1030's review). Each picker draws a chip for
  // its own input, so the screen keeps exactly one of them holding anything:
  // a choice in one empties the other, through that input's own `change`, which
  // clears its chip; and an empty `change` — a chip's ×, or the emptying just
  // described — clears the selection only when it came from the picker that
  // went empty. Without this a files chip stayed up naming files a folder had
  // replaced, and its × wiped the folder's selection under the folder's chip.
  const filesInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const chosenFrom = useRef<HTMLInputElement | null>(null);

  function choose(event: ChangeEvent<HTMLInputElement>): void {
    const input = event.currentTarget;
    const sources = sourcesOf(input.files);
    if (sources.length === 0) {
      if (chosenFrom.current !== input) {
        return;
      }
      chosenFrom.current = null;
    } else {
      chosenFrom.current = input;
      const other = input === filesInput.current ? folderInput.current : filesInput.current;
      if (other !== null && (other.files?.length ?? 0) > 0) {
        other.value = '';
        other.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    setChosen(sources);
    setOutcomes([]);
    setProgress(undefined);
  }

  async function start(): Promise<void> {
    const controller = new AbortController();
    cancellation.current = controller;
    setRunning(true);
    onRunning(true);
    setOutcomes([]);
    setProgress(undefined);
    // Recorded as the batch runs rather than read off the report at the end,
    // so that a cancelled run — and a run that throws for a reason that is
    // about this client rather than about a file — still tells the rest of the
    // page about the rides that did land. Cancelling is not rolling back.
    let wrote = false;
    try {
      // #2433: the rider's current calorie inputs, read once for the batch. A
      // read that fails costs a heart-rate ride its figure, never the import.
      const athlete = await port.store.getAthlete(port.athleteId).catch(() => undefined);
      const report = await importActivityFiles({
        sources: chosen,
        store: port.store,
        athleteId: port.athleteId,
        athlete,
        newActivityId: () => port.newActivityId(),
        now: () => port.now(),
        digest: async (bytes) => port.digest(bytes),
        timeZone: port.timeZone,
        signal: controller.signal,
        onProgress: (update) => {
          wrote ||= update.outcome.kind === 'imported';
          setProgress(update);
        },
      });
      setOutcomes(report.outcomes);
    } finally {
      setRunning(false);
      onRunning(false);
      cancellation.current = undefined;
      // Once, after the run, rather than per file: a three-hundred-file archive
      // would otherwise re-query and re-render the ride chooser three hundred
      // times while the import it is competing with is still going.
      if (wrote) {
        onStoreChanged();
      }
    }
  }

  const total = chosen.length;
  return (
    <>
      <p className="oyl-muted">
        Import a FIT, GPX or TCX file — including the bulk export from your Strava account.
      </p>
      {/* #5284, draft wording. Apart from the line above, which is ADR 0009 R3's own. */}
      <p className="oyl-muted">
        Compressed rides (.gz) are opened for you. A .zip has to be unzipped first: then choose the
        files or the folder from it.
      </p>
      <div className="oyl-transfer__form">
        <label htmlFor="oyl-import-files" id="oyl-import-files-label">
          Activity files
        </label>
        {/*
          ⚠️ **No `accept` attribute, deliberately.** `accept=".fit,.gpx,.tcx"`
          hides from the picker exactly the files #51's second criterion is
          about: a bulk export is full of things this client cannot decode, and
          a rider who selects the whole archive and is told per file what
          happened to each is the behaviour asked for. A filter that quietly
          drops them before the batch sees them reports on nothing.

          In the iOS app it carries one (`support/file-accept.ts`): with none,
          iOS offers *Take Photo or Video* here, and filming with sound ends an
          app that declares no microphone use (App Review, 2026-12-08). That
          value is `public.data`, every file, so nothing is hidden there either.
        */}
        <FileDrop hint="Or drop activity files here" labelId="oyl-import-files-label">
          <input
            ref={filesInput}
            id="oyl-import-files"
            className="oyl-input oyl-input--file"
            type="file"
            accept={fileOnlyAccept(shellKind(platformCapacitor()))}
            multiple
            onChange={choose}
          />
        </FileDrop>

        <label htmlFor="oyl-import-folder" id="oyl-import-folder-label">
          Or a whole folder
        </label>
        {/*
          The unzipped archive, in one gesture — hundreds of files across the
          directories the export was written with, which is #51's sixth
          criterion as a rider actually performs it. `webkitdirectory` is the
          only way a page gets a directory. It is non-standard and MDN records
          it as Baseline "newly available" since August 2025 (read 2026-09-06),
          which is all four engines; a browser without it shows an ordinary file
          picker, so the worst case is the input beside it. It is also what
          fills in `webkitRelativePath` — the archive-relative name `sourcesOf`
          reports each file under.

          Spread rather than written as a JSX attribute because `@types/react`
          19 does not declare it; React passes an unknown lowercase attribute
          through to the DOM unchanged.
        */}
        <FilePicker choose="Choose a folder" labelId="oyl-import-folder-label">
          <input
            {...DIRECTORY_PICKER}
            ref={folderInput}
            id="oyl-import-folder"
            className="oyl-input oyl-input--file"
            type="file"
            accept={fileOnlyAccept(shellKind(platformCapacitor()))}
            multiple
            onChange={choose}
          />
        </FilePicker>
      </div>
      <div className="oyl-transfer__form">
        {running ? (
          <Button
            variant="secondary"
            onClick={() => {
              cancellation.current?.abort();
            }}
          >
            Cancel import
          </Button>
        ) : (
          <Button
            onClick={() => {
              void start();
            }}
            disabled={total === 0}
          >
            {total === 0 ? 'Import' : `Import ${String(total)} file${total === 1 ? '' : 's'}`}
          </Button>
        )}
      </div>

      {/*
        A live region rather than a bar. jsdom has no layout and a screen reader
        has no width, so a percentage rendered as a rectangle is invisible to
        both — whereas a counted sentence is read out as it changes and is what
        a test can assert on. #51 asks that progress be *visible*; a number that
        is announced is more visible than a bar that is not.
      */}
      <p className={statusSurfaceClass('info')} role="status">
        {progressSentence(progress, running, total)}
      </p>
      {/*
        #4017: each file that was not imported says so in one plain sentence,
        in error styling, and the codec's own reason — the byte or character
        it stopped at — is behind its Details toggle. Not live: the status
        line above announces the batch, and a region per file would speak
        over it.
      */}
      {outcomes
        .filter((outcome) => outcome.kind === 'failed')
        .map((outcome, index) => (
          <StatusMessage
            key={`${String(index)}:${outcome.fileName}`}
            tone="danger"
            label={outcome.fileName}
            {...(outcome.reason === undefined
              ? {}
              : { more: { summary: 'Details', detail: outcome.reason } })}
          >
            {failureSentence(outcome)}
          </StatusMessage>
        ))}

      <ChartSlot
        caption="What happened to each file"
        columns={['File', 'Result', 'Detail']}
        rows={outcomes.map(rowOf)}
        emptyMessage="Nothing imported yet. Choose files above and every one of them is listed here by name."
      />

      <CoursePanel port={port} offers={courseOffers(chosen, outcomes)} />
    </>
  );
}

/** What the Import section's ⓘ holds — #1031, a "More about importing" until then. */
function ImportHelp(): JSX.Element {
  return (
    <>
      <p className="oyl-muted">
        Choose as many as you like; each one is reported on its own, and one file that cannot be
        read does not stop the rest.
      </p>
      {/*
        #232's third criterion: the two importers' distinct purposes are
        stated where a rider chooses, not only in the code. The wording is a
        constant in `routes/two-importers.ts` so that this screen, the routes
        screen and the trainer game's empty picker cannot drift into three
        paraphrases of one distinction. ⚠️ Tucked since #666 — it is an
        explanation of where a route lives, not a safety sentence — and still
        on this screen, in the Import section's help, where #232 asked for it.
      */}
      <p className="oyl-muted">
        {FILES_IMPORT_MEANS} <a href={hrefFor(routeById('routes'))}>Routes</a> is where they live.
      </p>
    </>
  );
}

/**
 * "Did you mean a route?" — #232's first criterion.
 *
 * ⚠️ **Every GPX, TCX or FIT file that decoded is listed here, flagged or not**,
 * and one with no positions too: pressing it says why not. The heuristic
 * in `course-shaped.ts` decides only whether a row carries a sentence; the
 * button is unconditional, which is what makes a wrong guess in either
 * direction cost one click. `route-from-import.ts` says the same thing from the
 * other end, and `courseOffers` is where it is enforced.
 *
 * Nothing here is undone by pressing it: the file has already been imported as
 * a ride (or refused as one), and making a route is an addition. A rider who
 * meant a route and got a ride can delete the ride from the activities screen,
 * which is a separate, ordinary action rather than something this button has to
 * guess at.
 */
function CoursePanel({
  port,
  offers,
}: {
  readonly port: TransferPort;
  readonly offers: readonly CourseOffer[];
}): JSX.Element | null {
  const [message, setMessage] = useState<
    { tone: StatusTone; text: string; detail?: string } | undefined
  >(undefined);
  const [made, setMade] = useState<readonly string[]>([]);

  if (offers.length === 0) {
    return null;
  }

  async function make(offer: CourseOffer): Promise<void> {
    const outcome = await routeFromImportedFile({
      source: offer.source,
      store: port.store,
      owner: port.athleteId,
      id: port.newRouteId(),
      now: port.now(),
    });
    if (outcome.status === 'refused') {
      setMessage({
        tone: 'warning',
        text: outcome.message,
        ...(outcome.detail === undefined ? {} : { detail: outcome.detail }),
      });
      return;
    }
    setMade((previous) => [...previous, offer.source.fileName]);
    setMessage({
      tone: 'success',
      text: `Saved “${outcome.record.name}” as a route. It is private. Find it on Routes, or ride it in the Trainer game.`,
    });
  }

  return (
    // Named by its heading since #3648: inside the list–detail layout's two
    // named panes, an unnamed `section` is a landmark a list cannot tell apart.
    <section className="oyl-transfer__courses" aria-labelledby="oyl-transfer-courses-heading">
      <h3 id="oyl-transfer-courses-heading">Did you mean a route?</h3>
      <p className="oyl-muted">
        A route is a course you plan to ride, and it is what the{' '}
        <a href={hrefFor(routeById('game'))}>Trainer game</a> rides. Any GPX, TCX or FIT file you
        just chose that has a GPS track can be made into one here — the file is read again from your
        device, so there is nothing to find.
      </p>
      <ul>
        {offers.map((offer) => (
          <li key={offer.source.fileName}>
            <span>{offer.source.fileName}</span>
            {offer.note !== undefined && <span> — {offer.note}</span>}{' '}
            <Button
              variant="secondary"
              onClick={() => {
                void make(offer);
              }}
            >
              {/* The filename is in the label rather than only in the row, so
                  the control is named: #48's audit counts an unnamed control as
                  a violation, and a page of "Make a route" buttons tells a
                  screen-reader user which file each one is for only by
                  position. */}
              Make a route from {offer.source.fileName}
              {made.includes(offer.source.fileName) ? ' again' : ''}
            </Button>
          </li>
        ))}
      </ul>
      {message !== undefined && (
        <StatusMessage
          tone={message.tone}
          // #4126: the parser's words behind a Details toggle, as RoutesView
          // shows the same refusal (#4017).
          {...(message.detail === undefined
            ? {}
            : { more: { summary: 'Details', detail: message.detail } })}
          live
        >
          {message.text}
        </StatusMessage>
      )}
    </section>
  );
}

/**
 * The plain sentence for a file that was not imported — #4017. A failure with
 * no code has none of the codec's words to hide, so it keeps its reason.
 */
function failureSentence(outcome: ImportOutcome): string {
  return outcome.code === undefined ? (outcome.reason ?? '') : FAILURE_SENTENCE[outcome.code];
}

/** One row of the report: the filename first, because that is what is looked up. */
function rowOf(outcome: ImportOutcome): readonly ReactNode[] {
  const detail =
    outcome.kind === 'failed'
      ? failureSentence(outcome)
      : (outcome.reason ??
        (outcome.faults.length === 0 ? '' : <ImportFaults faults={outcome.faults} />));
  return [outcome.fileName, OUTCOME_WORD[outcome.kind], detail];
}

/**
 * What was wrong with a file that imported anyway, in the Detail column —
 * #4082. One plain sentence per kind of fault; the codec's own sentences —
 * the byte or the character, the field number — are under a Details toggle,
 * as a refused file's are (#4017) and Credits' file paths (#4016). Neither
 * half names a coordinate's value (`import-batch.ts` §`FAULT_SENTENCE`).
 */
function ImportFaults({ faults }: { readonly faults: ImportOutcome['faults'] }): JSX.Element {
  return (
    <>
      {faultSentences(faults).join(' ')}
      <details className="oyl-notices-more">
        <summary>Details</summary>
        <ul>
          {faults.map((fault, index) => (
            // By position: two faults may carry the same words.
            <li key={index}>{fault.message}</li>
          ))}
        </ul>
      </details>
    </>
  );
}

/** "1 file", "2 files" — #4017's "1 of 1 files". */
function files(count: number): string {
  return `${String(count)} file${count === 1 ? '' : 's'}`;
}

function progressSentence(
  progress: ImportProgress | undefined,
  running: boolean,
  total: number,
): string {
  if (progress === undefined) {
    return running
      ? `Reading ${files(total)}.`
      : total === 0
        ? 'No files chosen yet.'
        : `${files(total)} ready to import.`;
  }
  const done = `${String(progress.completed)} of ${files(progress.total)}`;
  const last = `${progress.outcome.fileName}: ${OUTCOME_WORD[progress.outcome.kind].toLowerCase()}`;
  return running ? `Importing — ${done}. Last: ${last}.` : `Finished ${done}. Last: ${last}.`;
}

/** Choose a ride, choose a format, get a file. */
function ExportPanel({
  port,
  storeRevision,
  asked,
}: {
  readonly port: TransferPort;
  /** Changes when something else on this page has written a ride. @see TransferView */
  readonly storeRevision: number;
  /** #4009: the ride the address asked for, chosen first where it is on the device. */
  readonly asked?: string | undefined;
}): JSX.Element {
  const [rides, setRides] = useState<readonly ActivitySummary[]>([]);
  const [selected, setSelected] = useState<string>('');
  const applied = useRef<string | undefined>(undefined);
  const [format, setFormat] = useState<ActivityFileFormat>('fit');
  const [message, setMessage] = useState<SaveSaid | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const units = useUnits();

  // ⚠️ `storeRevision` is a dependency and not an unused prop: `port` is built
  // once in `main.tsx` and never changes, so it alone would pin this list to
  // whatever was on disk when the page was opened. Removing it from here is the
  // mutation `TransferView.test.tsx`'s two-panel test goes red on.
  const load = useCallback(async (): Promise<void> => {
    const found = await port.store.listActivitySummaries(port.athleteId);
    setRides(found);
    // #4009: the ride the address asked for is chosen once per asking, so a
    // later reload of the list (an import beside it) keeps the rider's choice.
    const wanted =
      asked !== undefined && asked !== applied.current && found.some((ride) => ride.id === asked)
        ? asked
        : undefined;
    applied.current = asked;
    setSelected((current) => wanted ?? (current === '' ? (found[0]?.id ?? '') : current));
  }, [port, storeRevision, asked]);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(): Promise<void> {
    if (selected === '' || saving) {
      return;
    }
    setSaving(true);
    try {
      const { file, lost } = await exportActivity({
        store: port.store,
        athleteId: port.athleteId,
        activityId: selected as ActivityId,
        format,
      });
      const how = await trySave(port.save, file);
      // #162. The file saved either way — the encoder's contract is bytes plus
      // faults, and a lossy file is still a file the rider asked for. What
      // changes is that they are told, in the same place they are told it
      // worked, rather than finding out from a reader months later.
      //
      // `warning` rather than `success` when something was lost, because a
      // rider skimming for the green line is exactly the person who needs to
      // notice. `lost` is empty on a clean export, so this is not an
      // always-on caveat.
      //
      // #5068: and *saved* only of a file that was. In an app that is what the
      // system's own save screen answered.
      const short =
        lost.length === 0 ? '.' : `, but not everything fitted in the file — ${lost.join('; ')}.`;
      setMessage(
        saidOf(
          how,
          {
            chosen: `This ride was saved in the folder you chose${short}`,
            downloads: `Saved ${file.fileName}${short}`,
          },
          lost.length === 0 ? 'success' : 'warning',
        ),
      );
    } catch (error: unknown) {
      setMessage({
        tone: 'warning',
        text:
          error instanceof ActivityExportError
            ? `That ride was not exported — ${error.message}.`
            : 'That ride was not exported, and the reason was not one this screen knows about.',
      });
    } finally {
      setSaving(false);
    }
  }

  if (rides.length === 0) {
    return (
      <p className="oyl-muted">
        {/* #3648: "import one above" until Import became a job of its own. */}
        There are no rides on this device yet. Record one, or import one, and it can be exported
        from here.
      </p>
    );
  }

  const lossy = lossyChannelNames(format);
  return (
    <>
      <p className="oyl-muted" data-oyl-kept-visible="">
        An exported file carries your <strong>real</strong> track — the ride as it was recorded,
        with nothing removed. Privacy zones exist for what gets published, and this is your own copy
        of your own data.
      </p>
      <div className="oyl-transfer__form">
        <label htmlFor="oyl-export-ride">Ride</label>
        <select
          id="oyl-export-ride"
          className="oyl-input oyl-input--wide"
          value={selected}
          onChange={(event) => {
            setSelected(event.target.value);
          }}
        >
          {rides.map((ride) => (
            <option key={ride.id} value={ride.id}>
              {rideLabel(ride, units)}
            </option>
          ))}
        </select>

        <label htmlFor="oyl-export-format">Format</label>
        <select
          id="oyl-export-format"
          className="oyl-input oyl-input--wide"
          value={format}
          onChange={(event) => {
            setFormat(event.target.value as ActivityFileFormat);
          }}
        >
          {FORMATS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>

        <Button
          variant="secondary"
          unavailable={saving}
          onClick={() => {
            void run();
          }}
        >
          Export
        </Button>
      </div>
      {lossy.length === 0 ? (
        <p className="oyl-muted">FIT carries every channel this device stores.</p>
      ) : (
        <p className="oyl-muted">
          {`This format cannot carry: ${lossy.join(', ')}. The stored ride keeps them.`}
        </p>
      )}
      <SaveMessage said={message} />
    </>
  );
}

/**
 * Every ride on this device, plus a manifest, in one press.
 *
 * #35: *"this project's pitch is that it is the free, open alternative that
 * does not hold your data hostage. A migration path out is the credibility of
 * that pitch. A user who cannot leave has not chosen to stay."* The panel above
 * exports one ride; a rider leaving has a library.
 *
 * ⚠️ **It says what the archive contains before it is made, not after.** The
 * files carry the true track and the manifest carries every privacy zone —
 * correct for the athlete's own copy, and a concentration of exactly the data
 * ADR 0004 exists to protect. A rider about to put that in a cloud folder is
 * owed the sentence before they press the button, not a caveat underneath the
 * result.
 *
 * **In the apps it is one file, saved once** (#5068, `export-archive.ts`): a
 * save screen for every ride is not usable. There *saved*, the cursor and what
 * the erase may rest on all wait for the system to say the file was written.
 */
function TakeEverythingPanel({
  port,
  storeRevision,
  onArchive,
}: {
  readonly port: TransferPort;
  readonly storeRevision: number;
  readonly onArchive: (archive: ArchiveState) => void;
}): JSX.Element {
  const { openFile } = port;
  /** What an app's export ended as, in place of `report`. */
  const [archived, setArchived] = useState<SaveSaid | undefined>(undefined);
  /** The file is made and the system's save screen is open for it. */
  const [choosing, setChoosing] = useState(false);
  /** What the files of this export hold between them, for a library in two. */
  const carried = useRef(new Set<string>());
  /** Which file of this export is the next. */
  const part = useRef(1);
  /** The revision now, for a run that began at an earlier one. */
  const revision = useRef(storeRevision);
  useEffect(() => {
    revision.current = storeRevision;
  }, [storeRevision]);
  const [format, setFormat] = useState<ActivityFileFormat>('fit');
  const [progress, setProgress] = useState<AccountExportProgress | undefined>(undefined);
  const [report, setReport] = useState<AccountExportReport | undefined>(undefined);
  const [running, setRunning] = useState(false);
  const [failed, setFailed] = useState(false);
  /**
   * Where the last run stopped, carried to the next press — #306.
   *
   * ⚠️ **Until #306 nothing held this and the panel said "run it again to
   * continue" anyway.** `exportEverything` computed `continueAfter`, the
   * sentence below quoted it, and `run` passed no `after` — so a second press
   * re-exported the library from the start and a rider who had stopped one got
   * duplicates instead of the rest. An optional argument nobody supplies is
   * well typed and invisible to `check:wiring` (§4j §Limits, the third entry),
   * which is exactly the shape that defect had.
   */
  const [resumeFrom, setResumeFrom] = useState<AccountExportCursor | undefined>(undefined);
  /**
   * Whether the run the report describes was a continuation.
   *
   * Separate from `resumeFrom`, which is about the *next* press. Without it a
   * finished resume reads "Saved 2 rides." to a rider with nine hundred of
   * them — which is the thing the issue calls out as making this defect
   * invisible: nothing distinguished "the archive is complete" from "the
   * archive is complete as far as this run got".
   */
  const [resumedRun, setResumedRun] = useState(false);
  const cancel = useRef<AbortController | undefined>(undefined);

  // An app's export ends with its screen. Nothing would be left to say how it
  // ended, and *Erase* on a later visit could not know that it was running.
  useEffect(
    () => () => {
      if (openFile !== undefined) cancel.current?.abort();
    },
    [openFile],
  );

  // Reset when something else on the page writes a ride, so a report cannot
  // outlive the library it describes — the same reason the panel above takes
  // `storeRevision`.
  //
  // ⚠️ **The cursor goes with it, and that is the more important half.** It
  // names a place in a list ordered by `[startedAt, id]`; a ride imported on
  // this page can land *before* it, and resuming past one a rider has just
  // added would leave it out of the archive silently. Starting over repeats
  // files, which costs disk and nothing else.
  useEffect(() => {
    setReport(undefined);
    setProgress(undefined);
    setResumeFrom(undefined);
    setResumedRun(false);
    setArchived(undefined);
  }, [storeRevision]);

  /** One file of everything, for an app. A rejection is a file that was not saved. */
  async function runArchive(
    open: NonNullable<TransferPort['openFile']>,
    signal: AbortSignal,
    resumed: boolean,
  ): Promise<void> {
    onArchive({ running: true });
    if (!resumed) {
      carried.current = new Set();
      part.current = 1;
    }
    const began = revision.current;
    let saved: ArchiveState['saved'];
    try {
      const ended = await exportArchive({
        store: port.store,
        athleteId: port.athleteId,
        format,
        signal,
        openFile: open,
        part: part.current,
        onProgress: setProgress,
        onReady: () => {
          setChoosing(true);
        },
        ...(resumeFrom === undefined ? {} : { after: resumeFrom }),
      });
      if (ended.kind !== 'saved' && ended.kind !== 'unchecked') {
        setArchived(ARCHIVE_NOT_SAVED[ended.kind]);
        return;
      }
      // ⚠️ Only here: a cursor moved for a file nobody has would leave its rides
      // out of the next one.
      // Nor a cursor from before an import, which can land behind it: the effect
      // above has dropped that one, and this must not bring it back.
      const stale = revision.current !== began;
      const report = stale ? { ...ended.report, continueAfter: undefined } : ended.report;
      setResumeFrom(report.continueAfter);
      part.current += 1;
      // One that nobody saw where it went is nothing for an erase to rest on.
      const unchecked = ended.kind === 'unchecked';
      if (!unchecked) for (const mark of report.carried) carried.current.add(mark);
      const { whole, recordings } = await comparedWith(carried.current, port);
      const current = !stale && whole;
      if (current) saved = { at: new Date(), carried: carried.current };
      setArchived({
        tone:
          !unchecked && isWhole(report, format) && (current || report.continueAfter !== undefined)
            ? 'success'
            : 'warning',
        text: archiveSentence(report, { format, resumed, current, stale, unchecked, recordings }),
      });
    } catch (error) {
      setArchived(ARCHIVE_NOT_SAVED[failureOf(error)]);
    } finally {
      setChoosing(false);
      onArchive({ running: false, saved });
    }
  }

  async function run(): Promise<void> {
    const controller = new AbortController();
    cancel.current = controller;
    setRunning(true);
    setReport(undefined);
    setFailed(false);
    setArchived(undefined);
    setProgress(undefined);
    // Read once, here: `resumeFrom` is cleared below on a finished library, and
    // the sentence has to say whether *this* run was a continuation rather than
    // what the panel offers next.
    const resumed = resumeFrom !== undefined;
    setResumedRun(resumed);
    try {
      if (openFile !== undefined) {
        await runArchive(openFile, controller.signal, resumed);
        return;
      }
      const finished = await exportEverything({
        store: port.store,
        athleteId: port.athleteId,
        format,
        signal: controller.signal,
        onFile: async (file) => {
          await port.save(file);
        },
        onProgress: setProgress,
        ...(resumeFrom === undefined ? {} : { after: resumeFrom }),
      });
      setReport(finished);
      setResumeFrom(finished.continueAfter);
    } catch {
      // `exportEverything` swallows anything one ride did; reaching here means
      // the run itself failed, and saying nothing would leave a rider watching
      // a stopped progress line with no idea whether they have their data.
      //
      // ⚠️ `resumeFrom` is deliberately left alone. A run that threw reported
      // no cursor at all, so the last one that did is still the newest thing
      // known to have been exported — clearing it would restart a library the
      // rider has most of, and advancing it is not possible. The same
      // conservative posture as `lastFinished`, which points at the last ride a
      // run *finished* rather than the last one it looked at.
      setReport(undefined);
      setFailed(true);
    } finally {
      setRunning(false);
      cancel.current = undefined;
    }
  }

  return (
    <>
      {/* #1013: what the archive carries is what leaves this device in it, so it
        is kept on the screen beside what that means, not behind a help. */}
      <p className="oyl-muted" data-oyl-kept-visible="">
        One file per ride plus <code>{MANIFEST_FILE_NAME}</code>, which carries your thresholds,
        privacy zones, routes, workouts and the public half of this device&rsquo;s signing key.
      </p>
      <p className="oyl-muted" data-oyl-kept-visible="">
        The archive holds your <strong>real</strong> tracks and the centres of your privacy zones.
        That is why it deserves the same care as the rides themselves. Your private key is never
        written to any of it.
      </p>
      {openFile === undefined ? null : (
        <p className="oyl-muted" data-oyl-kept-visible="">
          {ARCHIVE_IS_ONE_FILE_TEXT}
        </p>
      )}
      <div className="oyl-transfer__form">
        <label htmlFor="oyl-everything-format">Format</label>
        <select
          id="oyl-everything-format"
          className="oyl-input oyl-input--wide"
          value={format}
          disabled={running}
          onChange={(event) => {
            setFormat(event.target.value as ActivityFileFormat);
            // ⚠️ **Changing the format abandons the resume**, deliberately. The
            // cursor says which rides have been taken, not which files exist;
            // continuing into a different format would leave the first half of
            // one archive as FIT and the second as GPX, which is neither a
            // complete archive in either format nor anything a manifest
            // describes. Starting over costs a repeat, which is the cheaper of
            // the two mistakes.
            //
            // The report goes too: its sentence names the Continue control, and
            // leaving it up beside a button that now says "Export everything"
            // is the screen contradicting itself.
            setResumeFrom(undefined);
            setResumedRun(false);
            setReport(undefined);
            setArchived(undefined);
          }}
        >
          {FORMATS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <Button
          variant="secondary"
          disabled={running}
          onClick={() => {
            void run();
          }}
        >
          {resumeFrom === undefined ? 'Export everything' : 'Continue export'}
        </Button>
        {running && !choosing ? (
          <Button
            variant="secondary"
            onClick={() => {
              cancel.current?.abort();
            }}
          >
            Stop
          </Button>
        ) : null}
        {!running && resumeFrom !== undefined ? (
          // The way back. Without it a rider who stopped an export has no way
          // to ask for a whole archive again short of reloading the tab, and
          // the one thing a partial archive is missing is a manifest that
          // describes all of it.
          <Button
            variant="secondary"
            onClick={() => {
              setResumeFrom(undefined);
              setResumedRun(false);
              setReport(undefined);
              setArchived(undefined);
            }}
          >
            Start over
          </Button>
        ) : null}
      </div>
      {running && openFile !== undefined ? (
        <StatusMessage tone="info" live>
          {choosing ? ARCHIVE_READY_TEXT : archiveProgressText(progress)}
        </StatusMessage>
      ) : null}
      {running && openFile === undefined && progress !== undefined ? (
        <StatusMessage tone="info" live>
          {`Exported ${String(progress.completed)} of ${String(progress.total)}.`}
        </StatusMessage>
      ) : null}
      <SaveMessage said={archived} />
      {failed ? (
        <StatusMessage tone="warning" live>
          The export stopped before it finished. Anything already saved is on your machine; run it
          again to take the rest.
        </StatusMessage>
      ) : null}
      {report === undefined ? null : (
        <StatusMessage
          tone={report.failed === 0 && report.unreadable === 0 ? 'success' : 'warning'}
          live
        >
          {everythingSentence(report, resumedRun)}
        </StatusMessage>
      )}
    </>
  );
}

/** Beside what the archive carries, in the apps — #5068. */
export const ARCHIVE_IS_ONE_FILE_TEXT =
  'It is all saved as one .zip file, in a folder you choose when it is ready. To import a ride ' +
  'from it later, open the .zip file first and import the file inside.';

/** While the system's save screen is open. */
export const ARCHIVE_READY_TEXT =
  'Your file is ready. Choose where to save it. Nothing is saved until you do.';

/** While the file is being made. */
export function archiveProgressText(progress: AccountExportProgress | undefined): string {
  return progress === undefined
    ? 'Making your file. Nothing is saved yet.'
    : `Making your file: ${String(progress.completed)} of ${String(progress.total)} rides. Nothing is saved yet.`;
}

/** Every way an app's export of everything ends with no file. */
export const ARCHIVE_NOT_SAVED: Readonly<
  Record<'cancelled' | 'stopped' | 'failed' | 'damaged', SaveSaid>
> = {
  cancelled: {
    tone: 'warning',
    label: 'Not saved',
    text: 'You left without saving the file, so there is no copy. Export again to get one.',
  },
  stopped: {
    tone: 'warning',
    label: 'Not saved',
    text: 'You stopped the export, so there is no copy. Export again to get one.',
  },
  failed: {
    tone: 'warning',
    label: 'Not saved',
    text:
      'The file could not be saved, so there is no copy. Check that this device has free space, ' +
      'then export again.',
  },
  damaged: {
    tone: 'warning',
    label: 'Not saved',
    text:
      `The file could not be saved, so there is no copy. ${OLDER_FILE_TEXT} Check that this device ` +
      'has free space, then export again.',
  },
};

/**
 * Whether `carried` is all that this device holds now, and how many recordings
 * here could still be saved as rides. A device that cannot be asked is a no, and
 * none.
 */
async function comparedWith(
  carried: ReadonlySet<string>,
  port: TransferPort,
): Promise<{ readonly whole: boolean; readonly recordings: number }> {
  try {
    const held = await port.store.readHoldings(port.athleteId);
    return {
      whole: await isInCopy(held, port, carried),
      recordings: recordingsToSave(held.recordings).length,
    };
  } catch {
    return { whole: false, recordings: 0 };
  }
}

/** What single rides lost in a format that holds the rest of them. */
function lostIn(report: AccountExportReport): readonly string[] {
  return [...new Set(report.outcomes.flatMap((each) => each.lost))];
}

/**
 * Whether nothing was left out of this run's file but what the next one takes:
 * the rides still to come, and the pictures that go with the last of them.
 */
function isWhole(report: AccountExportReport, format: ActivityFileFormat): boolean {
  return (
    format === 'fit' &&
    report.failed === 0 &&
    report.unreadable === 0 &&
    lostIn(report).length === 0 &&
    (report.continueAfter !== undefined || report.pictures.written === report.pictures.kept)
  );
}

/** What a saved archive is said to hold, and what it does not. */
export function archiveSentence(
  report: AccountExportReport,
  {
    format = 'fit',
    resumed = false,
    current = true,
    stale = false,
    unchecked = false,
    recordings = 0,
  }: {
    readonly format?: ActivityFileFormat;
    /** An earlier file holds the rides before these. */
    readonly resumed?: boolean;
    /** Whether the files hold all that this device holds now. */
    readonly current?: boolean;
    /** Whether a ride was imported here while the file was made. */
    readonly stale?: boolean;
    /** Whether the system took it and the app could not see all of it there. */
    readonly unchecked?: boolean;
    /** How many recordings that no export carries could be saved as rides (#5189). */
    readonly recordings?: number;
  } = {},
): string {
  const count = (many: number, one: string): string =>
    `${String(many)} ${one}${many === 1 ? '' : 's'}`;
  const missing = report.pictures.kept - report.pictures.written;
  const more = report.continueAfter !== undefined;
  const lost = lostIn(report);
  return [
    `One file with ${count(report.exported, resumed ? 'more ride' : 'ride')} ` +
      (unchecked ? UNCHECKED_TEXT : 'was saved in the folder you chose.'),
    ...(report.failed === 0
      ? []
      : [`${count(report.failed, 'ride')} could not be put in it, and the file says which.`]),
    ...(lost.length === 0 ? [] : [`Not everything fitted in the ride files: ${lost.join('; ')}.`]),
    ...(format === 'fit'
      ? []
      : [
          `A ${format.toUpperCase()} file cannot carry ${lossyChannelNames(format).join(', ')}. ` +
            'FIT keeps more.',
        ]),
    ...(more
      ? [
          `There are more rides${missing === 0 ? '' : ', and pictures you kept'}. ` +
            'Press Continue export to save them in another file.',
        ]
      : [
          ...(missing === 0 ? [] : [`${count(missing, 'picture')} you kept did not fit in it.`]),
          ...(resumed && !stale ? ['That is the end of your library.'] : []),
          ...(current || unchecked || !isWhole(report, format)
            ? []
            : [
                COPY_NOT_CONFIRMED_TEXT,
                ...(recordings === 0 ? [] : [recordingsNotInCopyText(recordings)]),
              ]),
        ]),
    // #5208: a zone or a route that could not be read, whatever the format.
    ...(report.unreadable === 0 ? [] : [COPY_NOT_CONFIRMED_TEXT]),
  ].join(' ');
}

/**
 * What the finished export is told to a rider. One sentence, no jargon.
 *
 * `resumed` is the screen's knowledge and not the report's: `exportEverything`
 * is handed a cursor and has no idea whether one press or four produced the
 * archive. It changes "Saved 2 rides" into "Saved 2 more rides", which is the
 * difference between a rider believing they have their whole history and
 * knowing what this press added. #306.
 */
export function everythingSentence(report: AccountExportReport, resumed = false): string {
  const qualifier = resumed ? 'more ' : '';
  const parts = [
    `Saved ${String(report.exported)} ${qualifier}ride${report.exported === 1 ? '' : 's'}`,
  ];
  if (report.signedRecords > 0) {
    // #221. Said only when there are some: most libraries have none, and a
    // clause that is always present is one a rider stops reading. When there
    // are some it explains the second file per ride, which would otherwise be
    // an unexplained thing in a download folder.
    parts.push(
      `${String(report.signedRecords)} signed record${report.signedRecords === 1 ? '' : 's'} went with them`,
    );
  }
  if (report.failed > 0) {
    parts.push(`${String(report.failed)} could not be written`);
  }
  if (report.cancelled > 0) {
    parts.push(`${String(report.cancelled)} were not reached because you stopped it`);
  }
  if (report.continueAfter !== undefined) {
    // Said plainly rather than hidden: a rider who reads "saved 500 rides" and
    // has 900 would otherwise believe they had left with all of them.
    //
    // ⚠️ It names the control rather than saying "run it again", because since
    // #306 those are two different buttons and running it again from the start
    // is the other one.
    parts.push('there are more — press Continue export to take the rest');
  } else if (resumed) {
    // The other half of the ambiguity #306 names: a resumed run that finished
    // says how many *this press* added, and nothing else here would say that
    // the library is now behind you.
    parts.push('that is the end of your library');
  }
  return `${parts.join('; ')}.${report.unreadable === 0 ? '' : ` ${COPY_NOT_CONFIRMED_TEXT}`}`;
}

/**
 * The one irreversible control in the product.
 *
 * The last job in the list deliberately: the order of the jobs is the order a
 * rider leaving should do it in, and a rider who reads this heading first has
 * already passed the way to keep their history.
 *
 * ⚠️ It states what erasing cannot reach **before** the button rather than
 * after the result, and it names the signing-key consequence, which is the one
 * nobody expects — see `erase-device.ts` and ADR 0014 D-7.
 */
function ErasePanel({
  port,
  archive,
  onArchive,
  importing,
  focusable,
  onStoreChanged,
  onUnitsReset,
  onMassReset,
  onKitColourReset,
  onBicyclePaintReset,
  onRiderBodyReset,
}: {
  readonly port: TransferPort;
  /** What the apps know of a copy of what is about to go — #5068. */
  readonly archive: ArchiveState;
  readonly onArchive: (archive: ArchiveState) => void;
  /** Whether *Import* is writing rides behind this panel. */
  readonly importing: boolean;
  /** The job's heading's focus target while the job is chosen. @see FileJobBody */
  readonly focusable: HeadingFocus;
  readonly onStoreChanged: () => void;
  readonly onUnitsReset?: ((units: UnitSystem | undefined) => void) | undefined;
  readonly onMassReset?: ((mass: Kilograms | undefined) => void) | undefined;
  readonly onKitColourReset?: ((kitColour: KitColour | undefined) => void) | undefined;
  /** The same for the bicycle's paint (#5046): what the recreated row carries. */
  readonly onBicyclePaintReset?: ((paint: BicyclePaint | undefined) => void) | undefined;
  /** The same for which rider is drawn (#2839): what the recreated row carries. */
  readonly onRiderBodyReset?: ((riderBody: RiderBody | undefined) => void) | undefined;
}): JSX.Element {
  const [typed, setTyped] = useState('');
  const [done, setDone] = useState<string | undefined>(undefined);
  const [refused, setRefused] = useState<EraseRefusal | undefined>(undefined);
  /** The rider says that they have a copy, or want none. */
  const [settled, setSettled] = useState(false);
  const inApp = port.openFile !== undefined;
  const copy: CopyState = !inApp
    ? 'settled'
    : archive.running
      ? 'exporting'
      : importing
        ? 'importing'
        : archive.saved !== undefined || settled
          ? 'settled'
          : 'unknown';

  async function run(): Promise<void> {
    let holds: boolean;
    try {
      // Asked at the press, so what another tab wrote since is found too (#5097).
      holds = await holdsAnything(port);
    } catch {
      setRefused('failed');
      return;
    }
    const decision = eraseDecision(typed, holds, copy);
    if (!decision.ready) {
      setRefused(decision.refusal);
      return;
    }
    setRefused(undefined);
    const outOfDate = (): void => {
      onArchive({ running: false });
      setSettled(false);
      setRefused('copy-out-of-date');
    };
    try {
      // #5068: the copy is compared with the device at the moment it is relied
      // on, and what was compared once more as it is removed.
      let copy: ReturnType<typeof stillHolds> | undefined;
      if (archive.saved !== undefined) {
        const held = await heldInCopy(port, archive.saved.carried);
        if (held === undefined) {
          outOfDate();
          return;
        }
        copy = stillHolds(held);
      }
      const outcome = await eraseDevice(port.store, port.athleteId, {
        drafts: port.drafts,
        theme: port.theme,
        retiredHostedKey: port.retiredHostedKey,
        instance: port.instance,
        heldSnapshots: port.heldSnapshots,
        instanceAnalysis: port.instanceAnalysis,
        trainerTargets: port.trainerTargets,
        rememberedSensors: port.rememberedSensors,
        changedWorkouts: port.changedWorkouts,
        restorationHold: port.restorationHold,
        athlete: port.athleteRow,
        copy,
      });
      setDone(eraseSentence(outcome));
      setTyped('');
      setSettled(false);
      // ⚠️ After the erase succeeded, never before, and never on the failure
      // path below: the units on screen must follow the row that is actually
      // on disk. `port.athleteRow` is the row `eraseDevice` just put back, so
      // this reports what the preference has *become* rather than assuming it
      // became the default — a recreated row that carried a preference would
      // be followed rather than overridden.
      onUnitsReset?.(port.athleteRow.units);
      // The same, for the recorded mass (#325). Read off the row that was put
      // back rather than assumed absent, for the reason above.
      onMassReset?.(port.athleteRow.mass);
      // And the kit colour (#623), for the same reason.
      onKitColourReset?.(port.athleteRow.kitColour);
      // And the bicycle's paint (#5046).
      onBicyclePaintReset?.(port.athleteRow.bicyclePaint);
      // And which rider is drawn (#2839), likewise — the one choice, read by
      // the rule `main.tsx` reads it by (the owner's ruling of 2026-11-20).
      onRiderBodyReset?.(riderChoiceOf(port.athleteRow));
      // The other jobs list what the store holds. Without this they go on
      // offering rides that are no longer there, and a rider who presses Export
      // on one is told their own ride does not exist.
      onStoreChanged();
    } catch (error) {
      if (error instanceof StoreConflictError) {
        outOfDate();
        return;
      }
      // An erase that failed must not read as one that worked. It is the one
      // action here whose silent failure a rider would discover by finding
      // their history still on a device they thought they had wiped.
      setDone(undefined);
      setRefused('failed');
    }
  }

  return (
    <>
      {/*
        #1013: that an erase removes everything and what it cannot reach is kept
        on the screen — it is the last thing read before something that cannot
        be undone.

        ⚠️ Two parts since #1026, where it was one 1822 px tall in a third of a
        landscape tablet, and the itemised list of what goes is behind this
        job's ⓘ: "everything this device holds" above it already says what the
        list itemises, and the nineteen lines are one press away. What it
        CANNOT reach stays here, and the signing key stays beside the button.
        Since #3648 they are one job, and the confirmation is an `h3` under
        the job's `h2`. Nothing moved: the order is the order it was in.
      */}
      <div>
        <SectionHeading
          level={2}
          {...focusable}
          help={
            <>
              {inApp ? (
                <>
                  <p className="oyl-muted">{ERASE_NOT_IN_THE_COPY_LEAD}</p>
                  <ul>
                    {Object.values(ERASE_NOT_IN_THE_COPY).map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                  <p className="oyl-muted">{ERASE_IN_THE_COPY_TEXT}</p>
                </>
              ) : null}
              <p className="oyl-muted">What goes:</p>
              <ul>
                {ERASE_REMOVES.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </>
          }
        >
          Erase this device
        </SectionHeading>
        <KeptVisible>
          <p>
            This removes everything this device holds about you. When this finishes, it is finished
            on this device only.
          </p>
          <p className="oyl-muted">What this cannot reach:</p>
          <ul>
            {eraseCannotReach().map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </KeptVisible>
      </div>
      <div>
        <h3>{ERASE_CONFIRM_HEADING}</h3>
        <KeptVisible>
          <p>
            <strong>
              Erasing the signing key cannot be undone, and it cannot be recreated. Rides you have
              already exported go on verifying forever, but after this the device signs as a new
              identity.
            </strong>
          </p>
          {inApp ? (
            <p>
              {archive.saved === undefined
                ? ERASE_NO_COPY_TEXT
                : eraseCopySavedText(formatTimeOfDay(archive.saved.at))}
            </p>
          ) : null}
          {archive.saved === undefined ? null : <p>{ERASE_NOT_IN_THE_COPY_TEXT}</p>}
        </KeptVisible>
        {inApp && archive.saved === undefined ? (
          <p>
            <label>
              <input
                type="checkbox"
                checked={settled}
                onChange={(event) => {
                  setSettled(event.target.checked);
                }}
              />{' '}
              {ERASE_COPY_SETTLED_LABEL}
            </label>
          </p>
        ) : null}
        <div className="oyl-transfer__form">
          <label htmlFor="oyl-erase-confirm">{`Type “${ERASE_CONFIRMATION}” to confirm`}</label>
          <input
            id="oyl-erase-confirm"
            className="oyl-input oyl-input--wide"
            type="text"
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value);
            }}
          />
          <Button
            variant="secondary"
            onClick={() => {
              void run();
            }}
          >
            Erase everything
          </Button>
        </div>
        {refused === undefined ? null : (
          <StatusMessage tone="warning" live>
            {ERASE_REFUSAL_TEXT[refused]}
          </StatusMessage>
        )}
        {done === undefined ? null : (
          <StatusMessage tone="success" live>
            {done}
          </StatusMessage>
        )}
      </div>
    </>
  );
}

/**
 * How one ride reads in the chooser: its name, how far and how long.
 *
 * Deliberately **not** exported. `format.ts`'s own note records what happened
 * last time a presentation helper was exported ahead of a second caller: it
 * outlived the caller it was written for while the surviving screen kept a
 * private copy, and the two disagreed. There is exactly one caller for this,
 * here. What it no longer keeps a private copy of is the *unit* — #238 moved
 * the divide and the label into `units/format.ts`, which is the one place
 * either is decided.
 */
function rideLabel(ride: ActivitySummary, units: UnitSystem): string {
  const minutes = `${String(Math.round(ride.movingTime / 60))} min`;
  // #1070: a stored 0 m says no distance is known, so the label leaves the
  // distance out rather than inventing "0.0 km" (`units/format.ts` §`shownDistance`).
  const known = shownDistance(ride.distance);
  // #4009: named as History names it (`library/ride-title.ts`).
  const name = rideTitle(ride);
  return known === undefined
    ? `${name} — ${minutes}`
    : `${name} — ${measurementText(formatDistance(known, units))}, ${minutes}`;
}

/**
 * The browser's `FileList` as lazy import sources.
 *
 * `file.arrayBuffer()` is not called here: the batch reads one file at a time,
 * and reading three hundred rides up front is every ride in memory at once.
 */
function sourcesOf(files: FileList | null): readonly ImportSource[] {
  if (files === null) {
    return [];
  }
  return [...files].map((file) =>
    openingCompressed({
      // `webkitRelativePath` is what the folder input above fills in, and it is
      // the name the rider recognises from their archive —
      // `activities/2019-01-10_1234567.gpx` rather than a bare filename that a
      // deep archive repeats. Empty for the plain file picker beside it, in which
      // case the bare name is the whole of it.
      //
      // ⚠️ **Tested for truthiness, not against `''`.** `lib.dom.d.ts` types
      // `webkitRelativePath` as a `string`, but it is a non-standard attribute
      // and jsdom does not implement it at all — so `=== ''` is `false` for
      // `undefined`, and every `File` a test constructs would be imported under
      // the filename `undefined`, typed as a `string` the whole way down into
      // `originalFile.key`. The store's own validation is what caught it.
      fileName: file.webkitRelativePath || file.name,
      byteLength: file.size,
      bytes: async () => new Uint8Array(await file.arrayBuffer()),
    }),
  );
}
