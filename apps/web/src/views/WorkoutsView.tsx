// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
  type FormEvent,
  type JSX,
} from 'react';

import {
  expandWorkout,
  unixSeconds,
  type Workout,
  type WorkoutBlock,
  type WorkoutTimeline,
} from '@onyourleft/domain';
import type { WorkoutId, WorkoutRecord } from '@onyourleft/store';

import { useOwnThresholds } from '../analysis/own-thresholds';
import type { AnalysisPort } from '../analysis/store-port';
import { ConfirmDialog } from '../design/ConfirmDialog';
import { Button, ButtonLink } from '../design/Button';
import { EmptyState } from '../design/EmptyState';
import { FileDrop } from '../design/FileDrop';
import { Reading } from '../design/Reading';
import { ScrollTable } from '../design/ScrollTable';
import { SectionHeading } from '../design/SectionHelp';
// The part's own module, not the kit's index: this list reaches only what it draws (#941).
import { StatusMessage } from '../design/StatusMessage';
import { Stepper } from '../design/Stepper';
import { ZoneKey, zonesPainted } from '../design/ZoneKey';
import { FILE_SAVED_TEXT, saidOf, trySave, type SaveSaid } from '../transfer/save-file';
import { SaveMessage } from '../transfer/SaveMessage';
import type { SaveFile } from '../transfer/store-port';
import {
  blockFromDraft,
  EMPTY_DRAFT,
  workoutToSave,
  type BlockDraft,
  type BuildRefusal,
} from '../workouts/build';
import { blockChartPaths, CARD_TOP_SHARE, type BlockChartPaths } from '../workouts/block-chart';
import {
  builtInFilterFromQuery,
  hrefForSavedWorkouts,
  hrefForWorkouts,
  isBuiltInId,
  workoutsListOf,
  type WorkoutsList,
} from '../workouts/built-in';
import {
  BLOCK_KIND_WORDS,
  blockTableRow,
  blockText,
  durationReadings,
  durationText,
  hardestFact,
  workoutRow,
  type WorkoutRow,
} from '../workouts/library';
import { deviceStorage } from '../game/hud/announce-preference';
import { clearChangedBySync } from '../workouts/changed-by-sync';
import { ProfileChart } from '../workouts/ProfileChart';
import { hrefForRidingSaved } from '../workouts/saved-ride';
import { WORKOUT_LIST_LIMIT, type WorkoutPort } from '../workouts/store-port';
import { exportedWorkout, workoutFromFile } from '../workouts/transfer';
import { WorkoutCard } from '../workouts/WorkoutCard';
import {
  CREATE_HEADING_ID,
  CreateLink,
  ListDetail,
  SELECTED_HEADING_ID,
} from '../shell/ListDetail';
import { hrefFor, hrefForSelection, routeById } from '../shell/routes';
import { inBrowserCopy } from '../support/release-channel';
import { BuiltInDetail, BuiltInWorkouts, ClearBuiltInFilters } from './BuiltInWorkouts';

/**
 * Workouts (#14) — the ones this device holds, and building a new one.
 *
 * ## What this screen is careful about
 *
 * **A percentage box is labelled as one and converted once.** `build.ts` is
 * where a typed `110` becomes `1.1 × threshold`, and this screen never does
 * that arithmetic itself. The two numbers are a factor of a hundred apart and
 * both are valid as far as every type in the program is concerned, which is
 * why the conversion has exactly one home.
 *
 * **A refusal is shown and nothing is written.** `SegmentsView.tsx`'s rule: a
 * screen that showed one thing and stored another would be lying in whichever
 * direction was convenient. Every refusal here comes back from a pure function
 * that is tested on its own.
 *
 * **Blocks are added one at a time and listed in order.** A workout is built
 * up rather than typed into one box, because the alternative is a text format,
 * and there is no workout file format — ADR 0009 and docs/agents/scope-and-ip.md §6 record why,
 * and #202 is the issue that settles it.
 *
 * **Colour carries nothing.** A block's kind is a word in its own cell, for
 * `AnalysisView.tsx`'s reason, and the workout's shape is a sentence — see
 * `library.ts` for why the words are the primary form and not a fallback.
 * Since #1043 a block chart sits beside those words, on a saved workout and in
 * the builder, `aria-hidden` and repeating them (`workouts/BlockChart.tsx`).
 *
 * **A list beside its detail — #670.** The saved workouts are the list;
 * choosing one (`#/workouts/selected/<id>`) puts it, with its export and its
 * delete, at the head of the detail pane, above the builder and the import
 * that the pane always holds. A workout not in the list the screen read is
 * read on its own (`store-port.ts` §`getWorkout`, whose first caller this is).
 *
 * ⚠️ **Nothing here rides a workout.** *Ride it* (#2306, and #3667 for a saved
 * one) is a link to the Ride screen with the workout offered first; the press
 * there is the one that takes control of the trainer.
 */

/** The words for a block kind, in the order the picker offers them (`library.ts` §`BLOCK_KIND_WORDS`). */
const BLOCK_KINDS: readonly { readonly kind: BlockDraft['kind']; readonly label: string }[] = (
  ['steady', 'intervals', 'ramp', 'free-ride', 'heart-rate-hold'] as const
).map((kind) => ({ kind, label: BLOCK_KIND_WORDS[kind] }));

export interface WorkoutsViewProps {
  /**
   * `undefined` where this browser has no local store — the same shape every
   * other screen's port has, and for the same reason: the accessibility suite
   * renders every route on a machine with no IndexedDB worth the name.
   */
  readonly port?: WorkoutPort | undefined;
  /** Injected so the suite can assert what was written. `main.tsx` passes the real clock. */
  readonly now?: () => number;
  /**
   * Hands a file to the browser to download. `undefined` where this build has
   * no way to save one, and the export control is then not offered at all
   * rather than offered and inert — `RoutesView.tsx`'s rule.
   */
  readonly save?: SaveFile | undefined;
  /**
   * The selected workout's id, from `#/workouts/selected/<id>` — #670. Since
   * #2304 it may name a built-in (`workouts/built-in.ts` §`BUILT_IN_ID_PREFIX`),
   * which is never looked up in the store.
   */
  readonly selected?: string | undefined;
  /** The address's query, the built-in list's filter — #2304, `routes.ts` §`RouteMatch.query`. */
  readonly query?: string | undefined;
  /**
   * The rider's thresholds, for a tailored built-in in watts — #2305. The
   * analysis port, as the ride screen's, because it is the one port that may
   * read the athlete record. Absent, every target stays a share of threshold.
   */
  readonly analysis?: AnalysisPort | undefined;
}

/** A selected workout that was not in the list, read on its own. */
type Fetched =
  | { readonly id: string; readonly kind: 'found'; readonly entry: WorkoutEntry }
  | { readonly id: string; readonly kind: 'missing' }
  | { readonly id: string; readonly kind: 'failed' };

/**
 * A listed workout, and the record it came from.
 *
 * ⚠️ **Both, rather than the row alone.** A `WorkoutRow` is a summary built for
 * reading — a duration in words, a shape in a sentence — and nothing in it can
 * be encoded back into a file. Keeping the record beside it means export
 * re-encodes what the list already decoded instead of reading the store a
 * second time, which is the call `RoutesView.tsx` makes for a much heavier row.
 */
interface WorkoutEntry {
  readonly row: WorkoutRow;
  readonly record: WorkoutRecord;
}

/** A workout in the list: its entry, and what its card draws. */
interface ListedWorkout extends WorkoutEntry {
  /**
   * The card's block chart — #941, and since the owner's ruling of 2026-11-04
   * on #2125 the block chart's own drawing, in zone colours. From the record
   * already in hand: drawing it costs no read. The workout is expanded once per
   * load, handed to `workoutRow` (which would otherwise expand it again) and
   * drawn here once, so the list's zone key reads the same paths the cards draw.
   */
  readonly chart: BlockChartPaths;
}

/**
 * The zones any card in the list paints, lowest first — what the list's one
 * {@link ZoneKey} names (#2039, SC 1.4.1).
 */
function zonesOnCards(entries: readonly ListedWorkout[]): readonly number[] {
  return [...new Set(entries.flatMap(({ chart }) => zonesPainted(chart.bands)))].sort(
    (a, b) => a - b,
  );
}

/**
 * A workout's profile — #1043, drawn with its scale and minutes since #3666
 * (`workouts/ProfileChart.tsx`) — or nothing, for one that cannot be expanded.
 *
 * The builder hands it blocks that are each valid but may not yet make a
 * rideable workout (none at all, or more than `MAXIMUM_SEGMENTS` between them):
 * `expandWorkout` refuses those, and the builder's own refusal is what says so
 * when the rider presses *Save workout*. Drawn from the blocks as they stand,
 * so it follows every add and remove.
 */
const WorkoutBlockChart = memo(function WorkoutBlockChart({
  blocks,
}: {
  readonly blocks: Workout['blocks'];
}): JSX.Element | null {
  const timeline = useMemo((): WorkoutTimeline | undefined => {
    // An empty builder is not expanded at all: there is nothing to draw, and
    // `expandWorkout` would only throw (#941's count of expansions per load).
    if (blocks.length === 0) return undefined;
    try {
      return expandWorkout({ name: '', blocks });
    } catch {
      return undefined;
    }
  }, [blocks]);
  return timeline === undefined ? null : <ProfileChart segments={timeline.segments} />;
});

/**
 * The builder's profile — #3671: ALWAYS drawn, in a frame of its own under
 * "This workout", so the picture is there before the first block and adding
 * one never inserts it above the form. Empty, it is the frame with its rules
 * and axis, and the sentence that says to add a block sits inside it where
 * the zone key will be. The same element holds the drawing once there is one.
 */
const BuilderProfile = memo(function BuilderProfile({
  blocks,
}: {
  readonly blocks: Workout['blocks'];
}): JSX.Element {
  const timeline = useMemo((): WorkoutTimeline | undefined => {
    if (blocks.length === 0) return undefined;
    try {
      return expandWorkout({ name: '', blocks });
    } catch {
      return undefined;
    }
  }, [blocks]);
  return (
    <div className="oyl-builder-profile" data-oyl-builder-profile="">
      <ProfileChart segments={timeline?.segments ?? []} />
      {blocks.length === 0 ? (
        <p className="oyl-builder-profile__empty">No blocks yet. Add one above.</p>
      ) : null}
    </div>
  );
});

/**
 * "45 min · 3 blocks", beside "This workout" — #3671. The length is the
 * domain's own words; a set of blocks that cannot be expanded says its count.
 */
function builderSummary(blocks: Workout['blocks']): string | undefined {
  if (blocks.length === 0) return undefined;
  const count = `${String(blocks.length)} ${blocks.length === 1 ? 'block' : 'blocks'}`;
  try {
    return `${durationText(expandWorkout({ name: '', blocks }).totalSeconds)} · ${count}`;
  } catch {
    return count;
  }
}

/**
 * A saved workout's blocks as a table — #3666: one row per block as the rider
 * wrote it (`library.ts` §`blockTableRow`), so an intervals block is one row.
 * It is the profile's complete text alternative: every block, its length,
 * its target and its zone by name. The workout's shape sentence, which the
 * detail said under "Shape" until then, is the summary line just ahead of it.
 */
function BlocksTable({ entry }: { readonly entry: WorkoutEntry }): JSX.Element {
  return (
    <>
      {/* The shape sentence, as the table's summary just ahead of it: kept
          out of the caption, which names the scroll region. */}
      <dl className="oyl-blocks-summary">
        <dt>Shape</dt>
        <dd>{entry.row.shape}</dd>
      </dl>
      <ScrollTable className="oyl-table" caption="Blocks, in order">
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">Block</th>
            <th scope="col">Length</th>
            <th scope="col">Target</th>
            <th scope="col">Zone</th>
          </tr>
        </thead>
        <tbody>
          {entry.record.workout.blocks.map((block, index) => {
            const row = blockTableRow(block);
            return (
              // A block's place is its identity: the table is drawn whole.
              <tr key={index} data-oyl-block-row="">
                <td>{String(index + 1)}</td>
                <td>{row.block}</td>
                <td>{row.length}</td>
                <td>{row.target}</td>
                <td>{row.zone}</td>
              </tr>
            );
          })}
        </tbody>
      </ScrollTable>
    </>
  );
}

/**
 * A new workout's id: `workout-` and a random UUID, never the clock (#1100).
 * Since saved workouts sync both ways across a rider's devices, an id is a
 * key on the instance, and one minted from a device's clock in milliseconds
 * — as it was until then — collides when two devices save in the same
 * millisecond, and the instance would then hold whichever synced last.
 * `crypto.randomUUID`, as a ride's and a route's id are (`main.tsx`).
 */
const newWorkoutId = (): WorkoutId => `workout-${globalThis.crypto.randomUUID()}` as WorkoutId;

export function WorkoutsView({
  port,
  now,
  save,
  selected,
  query,
  analysis,
}: WorkoutsViewProps): JSX.Element {
  const [entries, setEntries] = useState<readonly ListedWorkout[] | undefined>(undefined);
  // One object per address, so the built-in list (a `memo`) draws again only when it changes.
  const filter = useMemo(() => builtInFilterFromQuery(query), [query]);
  // #2304: a built-in is chosen by the same address and never read from the store.
  const builtIn = isBuiltInId(selected);
  const thresholds = useOwnThresholds(analysis);
  // #2304: the rider's own workouts or the built-ins, from the address.
  const shownList = workoutsListOf(query, selected);
  // Not on every keystroke the builder causes: only when the list is read again.
  const cardZones = useMemo(() => zonesOnCards(entries ?? []), [entries]);
  const [loadFault, setLoadFault] = useState<string | undefined>(undefined);
  const [refusal, setRefusal] = useState<BuildRefusal | undefined>(undefined);
  /**
   * #1165: a refused *Add block*, shown inside its own form beside the
   * button pressed. It shared {@link refusal}'s line until then, which #1161
   * moved above the block list (#1087), so on a phone the warning was above
   * the list, the chart and the whole form and a sighted rider saw nothing
   * happen.
   */
  const [blockRefusal, setBlockRefusal] = useState<BuildRefusal | undefined>(undefined);
  const [saved, setSaved] = useState<string | undefined>(undefined);
  const [draft, setDraft] = useState<BlockDraft>(EMPTY_DRAFT);
  const [blocks, setBlocks] = useState<readonly WorkoutBlock[]>([]);
  /*
   * #4542: "Block N added", after *Add block*, since the block list is now
   * below the form and may be under the fold. `turn` counts every add, so the
   * line is a NEW node each time and "Block 2 added" after a removal and a
   * second add is announced again. Nothing scrolls and focus stays put.
   */
  const [added, setAdded] = useState<
    { readonly position: number; readonly turn: number } | undefined
  >(undefined);
  // #3671: "45 min · 3 blocks" beside "This workout", once per change of the blocks.
  const summary = useMemo(() => builderSummary(blocks), [blocks]);
  /*
   * ⚠️ In state rather than read off the form, since #670's second review: a
   * chosen workout takes the builder's place in the detail pane, so the name
   * box is UNMOUNTED while one is shown — and an uncontrolled box came back
   * empty, with the blocks it was named for still listed above it.
   */
  const [name, setName] = useState('');
  const [pendingDelete, setPendingDelete] = useState<WorkoutRow | undefined>(undefined);
  const [fileFault, setFileFault] = useState<string | undefined>(undefined);
  const [fileNote, setFileNote] = useState<string | undefined>(undefined);
  const [exported, setExported] = useState<SaveSaid | undefined>(undefined);
  const [fetched, setFetched] = useState<Fetched | undefined>(undefined);
  const listCaptionId = useId();

  const clock = useCallback((): number => (now === undefined ? Date.now() / 1000 : now()), [now]);

  const reload = useCallback(async (): Promise<void> => {
    if (port === undefined) {
      setEntries([]);
      return;
    }
    try {
      const list = await port.store.listWorkouts(port.athleteId, WORKOUT_LIST_LIMIT);
      // ⚠️ `workoutRow` expands each workout, and `expandWorkout` validates.
      // A row that cannot be expanded is a row that could not be ridden, so the
      // list reports the failure rather than rendering a name a rider could
      // press.
      setEntries(
        list.map((record) => {
          const timeline = expandWorkout(record.workout);
          return {
            row: workoutRow(record, timeline),
            record,
            // #3665: every card on one scale, so two cards compare.
            chart: blockChartPaths(timeline.segments, { topShare: CARD_TOP_SHARE }),
          };
        }),
      );
      setLoadFault(undefined);
    } catch {
      // A store that throws is what "offline" looks like on this device: there
      // is no network to be offline from, and the screen says so rather than
      // rendering nothing.
      setEntries([]);
      setLoadFault(
        'Your saved workouts could not be read on this device. Everything here is stored ' +
          'locally, so this is not a connection problem — reload the page to try again.',
      );
    }
  }, [port]);

  useEffect(() => {
    void reload();
  }, [reload]);

  /*
   * Choosing a workout clears what the builder last SAID — #670's second
   * review. Those messages are drawn in the builder, which is not on screen
   * while a workout is chosen, and coming back re-mounted a live region still
   * holding "Saved …" from a save long past. Cleared on choosing rather than
   * on every change of `selected`, because deleting the chosen workout sets
   * "Deleted …" and THEN lets go of the selection, and that sentence is the
   * one the builder should show on arrival.
   */
  useEffect(() => {
    if (selected === undefined) return;
    setSaved(undefined);
    setRefusal(undefined);
    setBlockRefusal(undefined);
    setAdded(undefined);
    setFileNote(undefined);
    setFileFault(undefined);
  }, [selected]);

  /*
   * #723: what the chosen workout's own page last said goes with it. The
   * "Delete …?" confirmation and the "….json is ready" note belong to ONE
   * workout, and moving straight from it to another — a second list link, at
   * two panes, with no stop at the list between — kept both, so the next
   * workout's page asked to delete the previous one by name. Cleared on EVERY
   * change of `selected`, unlike the builder's messages above: nothing here is
   * set in the same turn as a change of selection that should survive it
   * (`onDelete` clears both itself before it lets the selection go).
   */
  useEffect(() => {
    setPendingDelete(undefined);
    setExported(undefined);
  }, [selected]);

  const inList =
    selected === undefined || builtIn
      ? undefined
      : entries?.find((entry) => entry.row.id === selected);
  const readAlone =
    selected !== undefined && !builtIn && entries !== undefined && inList === undefined;
  useEffect(() => {
    if (!readAlone || port === undefined || selected === undefined) {
      return undefined;
    }
    let live = true;
    port.store.getWorkout(port.athleteId, selected as WorkoutId).then(
      (record) => {
        if (!live) return;
        if (record === undefined) {
          setFetched({ id: selected, kind: 'missing' });
          return;
        }
        try {
          setFetched({ id: selected, kind: 'found', entry: { row: workoutRow(record), record } });
        } catch {
          setFetched({ id: selected, kind: 'failed' });
        }
      },
      () => {
        if (live) setFetched({ id: selected, kind: 'failed' });
      },
    );
    return () => {
      live = false;
    };
    // `entries` is here so a reload — after a delete — reads the workout again.
  }, [readAlone, port, selected, entries]);

  const onAddBlock = useCallback(
    (event: FormEvent<HTMLFormElement>): void => {
      event.preventDefault();
      const outcome = blockFromDraft(draft);
      if (outcome.status === 'refused') {
        setBlockRefusal(outcome.refusal);
        setRefusal(undefined);
        setSaved(undefined);
        setAdded(undefined);
        return;
      }
      // N comes from the same list the blocks are set to, so the two cannot disagree.
      const next = [...blocks, outcome.value];
      setBlocks(next);
      setAdded((last) => ({ position: next.length, turn: (last?.turn ?? 0) + 1 }));
      // The kind is kept and everything else cleared: a rider adding six
      // intervals blocks should not re-pick "Intervals" six times, and a rider
      // who wanted a different kind is one click from it.
      setDraft({ ...EMPTY_DRAFT, kind: draft.kind });
      setBlockRefusal(undefined);
      setRefusal(undefined);
      setSaved(undefined);
    },
    [blocks, draft],
  );

  const onRemoveBlock = useCallback((index: number): void => {
    setBlocks((current) => current.filter((_, at) => at !== index));
    setSaved(undefined);
    // A number that no longer names the block it named is not left saying it.
    setAdded(undefined);
  }, []);

  const onSave = useCallback(
    async (event: FormEvent<HTMLFormElement>): Promise<void> => {
      event.preventDefault();
      if (port === undefined) return;
      const outcome = workoutToSave({
        id: newWorkoutId(),
        owner: port.athleteId,
        name,
        blocks,
        now: clock(),
      });
      // One builder message at a time, as when the two shared a line.
      setBlockRefusal(undefined);
      if (outcome.status === 'refused') {
        setRefusal(outcome.refusal);
        setSaved(undefined);
        return;
      }
      await port.store.putWorkout(outcome.value);
      setRefusal(undefined);
      setAdded(undefined);
      setSaved(`Saved “${outcome.value.name}”.`);
      setBlocks([]);
      setDraft(EMPTY_DRAFT);
      /*
       * #723: the name goes with the blocks. The builder is a fresh workout
       * after a save — no blocks, the default draft — and a name left in the
       * box read as a workout of that name with nothing in it, which the next
       * one built here would silently inherit: two different workouts under
       * one name in the list. "Saved “…”." below still says what was saved.
       */
      setName('');
      await reload();
    },
    [blocks, clock, name, port, reload],
  );

  /**
   * ⚠️ **Re-encodes from the record already in hand.** The list read decoded it
   * — that is what `WORKOUT_LIST_LIMIT` budgets for — so reading the store
   * again would decode the same blocks to produce the same bytes.
   */
  const onExport = useCallback(
    (record: WorkoutRecord): void => {
      if (save === undefined) return;
      const file = exportedWorkout(record);
      setExported(undefined);
      void trySave(save, file).then((how) => {
        const holds = 'It holds the workout, not any ride you did of it.';
        setExported(
          saidOf(how, {
            chosen: `${FILE_SAVED_TEXT} ${holds}`,
            downloads: `${file.fileName} is ready. ${holds}`,
          }),
        );
      });
    },
    [save],
  );

  const onImport = useCallback(
    async (event: FormEvent<HTMLFormElement>): Promise<void> => {
      event.preventDefault();
      if (port === undefined) return;
      const chosen = new FormData(event.currentTarget).get('file');
      // ⚠️ `instanceof File` is NOT the test for "a file was chosen", and this
      // is the HTML specification rather than a quirk: a file input with no
      // selection still appends an entry, holding a `File` with an empty name,
      // a type of `application/octet-stream` and no body. So the obvious guard
      // passes, the empty body reaches the decoder, and a rider who pressed
      // import without choosing anything is told their file is not valid JSON.
      // The name is the discriminator — a chosen file always has one.
      if (!(chosen instanceof File) || chosen.name === '') {
        setFileNote(undefined);
        setFileFault('Choose a workout file to import.');
        return;
      }
      const outcome = workoutFromFile(await chosen.text(), {
        id: newWorkoutId(),
        owner: port.athleteId,
        now: clock(),
      });
      if (outcome.status === 'refused') {
        // Shown and nothing written. The refusal is a value a pure function
        // returned, which is what lets the test assert the sentence a rider
        // sees rather than that some error happened.
        setFileNote(undefined);
        setFileFault(outcome.refusal.message);
        return;
      }
      await port.store.putWorkout(outcome.record);
      setFileFault(undefined);
      setFileNote(`Imported \u201C${outcome.record.name}\u201D.`);
      await reload();
    },
    [clock, port, reload],
  );

  /**
   * *Save a copy* of a tailored built-in — #2305: the workout `tailorWorkout`
   * made, as an ordinary saved workout of the rider's own, through the same
   * port and the same read-back as a workout built here. Nothing new is
   * stored: a copy is indistinguishable from one built by hand.
   */
  const onSaveCopy = useCallback(
    async (copyName: string, workout: Workout): Promise<string> => {
      if (port === undefined) throw new Error('no store to save a copy in');
      const id = newWorkoutId();
      const at = unixSeconds(Math.floor(clock()));
      await port.store.putWorkout({
        id,
        createdBy: port.athleteId,
        name: copyName,
        workout: { ...workout, name: copyName },
        createdAt: at,
        updatedAt: at,
      });
      await reload();
      return id;
    },
    [clock, port, reload],
  );

  const onDelete = useCallback(
    async (row: WorkoutRow): Promise<void> => {
      if (port === undefined) return;
      await port.store.deleteWorkout(port.athleteId, row.id as WorkoutId);
      // Its mark as changed by a sync, if it had one, goes with it.
      clearChangedBySync(deviceStorage(), row.id);
      setPendingDelete(undefined);
      setExported(undefined);
      setSaved(`Deleted “${row.name}”.`);
      await reload();
      // The selection named what was just deleted; the list is where to be.
      if (selected === row.id) {
        globalThis.location.hash = hrefFor(routeById('workouts'));
      }
    },
    [port, reload, selected],
  );

  if (port === undefined) {
    return (
      <section>
        <h2>Workouts are not available in this browser</h2>
        <p>
          Workouts are stored on this device, and this browser has no local store this app can use.
          Nothing has been lost — a browser with local storage available will show your workouts.
        </p>
      </section>
    );
  }

  const needsTarget =
    draft.kind === 'steady' ||
    draft.kind === 'ramp' ||
    draft.kind === 'intervals' ||
    draft.kind === 'heart-rate-hold';

  const shown: Fetched | { readonly kind: 'found'; readonly entry: WorkoutEntry } | undefined =
    inList !== undefined
      ? { kind: 'found', entry: inList }
      : fetched?.id === selected
        ? fetched
        : undefined;

  const listed =
    entries === undefined ? (
      <p>Reading your workouts…</p>
    ) : (
      // #2304: the rider's own, apart from the built-ins below them.
      <div data-oyl-list="saved">
        {loadFault === undefined ? null : <StatusMessage tone="warning">{loadFault}</StatusMessage>}
        {entries.length === 0 ? (
          // #943: with nothing saved, *Build a workout* is the empty state's
          // one action rather than a line above it.
          <EmptyState
            art="workout"
            heading="Your first workout"
            level={3}
            action={
              <CreateLink route={routeById('workouts')} selection={selected} emptyState>
                Build a workout
              </CreateLink>
            }
          >
            <p>No workouts saved on this device yet.</p>
          </EmptyState>
        ) : (
          <>
            <p className="oyl-muted" id={listCaptionId}>
              Workouts saved on this device, newest first.
            </p>
            <ul className="oyl-pane-list" aria-labelledby={listCaptionId}>
              {entries.map(({ row, chart }) => (
                <WorkoutCard
                  key={row.id}
                  id={row.id}
                  name={row.name}
                  href={hrefForSelection(routeById('workouts'), row.id)}
                  current={row.id === selected}
                  totalSeconds={row.totalSeconds}
                  facts={hardestFact(row.hardestPercent, 'Hardest')}
                  chart={chart}
                />
              ))}
            </ul>
            {/* The cards' zones, each by number and name, once for the list —
                after it since #3665, so the first card is not pushed down. */}
            <ZoneKey zones={cardZones} />
          </>
        )}
      </div>
    );

  const list = (
    <>
      {entries?.length === 0 && shownList === 'saved' ? null : (
        <p>
          <CreateLink route={routeById('workouts')} selection={selected}>
            Build a workout
          </CreateLink>
        </p>
      )}
      {/* #2304: after the way to the builder, so that keeps its place. */}
      <ListSwitch shown={shownList} />
      {shownList === 'saved' ? listed : <BuiltInWorkouts filter={filter} selected={selected} />}
    </>
  );

  const chosen =
    selected === undefined ? null : builtIn ? (
      <BuiltInDetail id={selected} thresholds={thresholds} onSaveCopy={onSaveCopy} />
    ) : shown === undefined ? (
      <p>Reading this workout…</p>
    ) : shown.kind === 'found' ? (
      <div className="oyl-selected">
        {/*
          #3667: the pane's one primary, beside the name, so that it is on the
          first screen on a phone and does not push the profile down on a
          tablet (#3666). It starts nothing. 48 px tall, the owner's ruling for
          a control that starts the way to a ride.
        */}
        <div className="oyl-workout-lead">
          <h2 id={SELECTED_HEADING_ID} tabIndex={-1}>
            {shown.entry.row.name}
          </h2>
          <ButtonLink href={hrefForRidingSaved(shown.entry.record.id)} size="ride">
            <ActionOn action="Ride it" name={shown.entry.row.name} />
          </ButtonLink>
        </div>
        {/*
          #3666: heading, facts, the profile with its scale, its zone key,
          the blocks table, then the two occasional actions on one row. Those
          are not ride controls, so the picture rides above them
          (until then it sat under them, #1043's "pushes none of them down").
        */}
        <dl className="oyl-activity-card__facts">
          <div>
            <dt>Length</dt>
            <dd>
              {durationReadings(shown.entry.row.totalSeconds).map(({ value, unit }, index) => (
                // A pair's place is its identity: an hour's, then the minutes'.
                <Fragment key={index}>
                  {index === 0 ? null : ' '}
                  <Reading value={value} unit={unit} />
                </Fragment>
              ))}
            </dd>
          </div>
          <div>
            <dt>Hardest</dt>
            <dd>
              {shown.entry.row.hardestPercent === undefined ? (
                hardestText(shown.entry.row)
              ) : (
                <Reading value={`${String(shown.entry.row.hardestPercent)}%`} unit="of threshold" />
              )}
            </dd>
          </div>
          <div>
            <dt>Blocks</dt>
            <dd>
              <Reading value={String(shown.entry.row.blockCount)} />
            </dd>
          </div>
        </dl>
        <WorkoutBlockChart blocks={shown.entry.record.workout.blocks} />
        <BlocksTable entry={shown.entry} />

        <p className="oyl-workout-actions">
          {save === undefined ? null : (
            <Button
              variant="secondary"
              type="button"
              onClick={() => {
                onExport(shown.entry.record);
              }}
            >
              <ActionOn action="Export" name={shown.entry.row.name} />
            </Button>
          )}
          {/* #3666: the destructive one last, two spacing steps after the other. */}
          <Button
            variant="secondary"
            type="button"
            className="oyl-workout-actions__delete"
            onClick={() => {
              setPendingDelete(shown.entry.row);
            }}
          >
            <ActionOn action="Delete" name={shown.entry.row.name} />
          </Button>
        </p>
        <SaveMessage said={exported} />
        <ConfirmDialog
          open={pendingDelete !== undefined}
          onOpenChange={(open) => {
            if (!open) {
              setPendingDelete(undefined);
            }
          }}
          title={`Delete “${pendingDelete?.name ?? ''}”?`}
          confirmLabel={`Delete “${pendingDelete?.name ?? ''}”`}
          cancelLabel="Keep it"
          onConfirm={() => {
            if (pendingDelete !== undefined) {
              void onDelete(pendingDelete);
            }
          }}
        >
          <p>
            This removes the workout from this device. It does not affect any ride you have already
            recorded.
          </p>
        </ConfirmDialog>
      </div>
    ) : (
      <div className="oyl-selected">
        <h2 id={SELECTED_HEADING_ID} tabIndex={-1}>
          {shown.kind === 'missing' ? 'Workout not found' : 'This workout could not be read'}
        </h2>
        <p>
          {shown.kind === 'missing'
            ? 'No workout with that address is saved on this device. It may have been deleted, ' +
              'or it may be saved only on another of your devices' +
              (inBrowserCopy() ? '.' : ', and not yet brought here by a sync with your instance.')
            : 'It is stored on this device and could not be read back. Reload the page to try ' +
              'again.'}
        </p>
      </div>
    );

  return (
    <ListDetail
      route={routeById('workouts')}
      selection={selected}
      listLabel={shownList === 'saved' ? 'Saved workouts' : 'Built-in workouts'}
      // #3784: on the heading's line, so a filter adds no line over the cards.
      listAction={
        shownList === 'saved' ? undefined : (
          <ClearBuiltInFilters filter={filter} selected={selected} />
        )
      }
      detailLabel="Workout"
      backLabel="All workouts"
      detailWithoutSelection
      query={query}
      list={list}
      detail={
        chosen ?? (
          // #1014: building one and importing one sit side by side where the
          // pane is wide enough (`theme.css` §"A screen of sections"); pinned,
          // so the short import stays whole while the builder scrolls (#2125).
          <div className="oyl-sections oyl-sections--pinned">
            <div>
              <h2 id={CREATE_HEADING_ID} tabIndex={-1}>
                Build a workout
              </h2>

              {/*
            #1087: *Save workout*, its name and the line a save writes come
            FIRST, above the block list, so the builder's one primary does not
            move down with every block. Below the list it was about 120 px
            under the fold on a phone with four blocks, and 66 px above it on
            the owner's tablet in landscape, 16 px over the 50 px floor, which a
            fifth block would have spent (`controls-first.browser.spec.ts`
            §"#1050, #1087"). A rider names and saves what the list below holds.
          */}
              {/* #3671: the label over its box, and *Save workout* on the box's row. */}
              <form
                aria-label="Save this workout"
                className="oyl-builder-save"
                onSubmit={(event) => void onSave(event)}
              >
                <div className="oyl-form-grid__field oyl-builder-save__name">
                  <label htmlFor="workout-name">Name</label>
                  <input
                    className="oyl-input oyl-input--block"
                    id="workout-name"
                    name="name"
                    type="text"
                    value={name}
                    onChange={(event) => {
                      setName(event.target.value);
                    }}
                  />
                </div>
                <Button type="submit">Save workout</Button>
              </form>

              {/*
            Live since #670's review: each appears because the rider pressed
            *Save workout*, *Add block* or confirmed a delete, which is what
            `StatusMessage` §`live` is for — and without it the one sentence
            saying a save happened was never announced. ⚠️ Since #1165 a
            refused *Add block* is NOT here but in its own form, beside the
            button (`blockRefusal`).
          */}
              {refusal === undefined ? null : (
                <StatusMessage tone="warning" live>
                  {refusal.message}
                </StatusMessage>
              )}
              {saved === undefined ? null : (
                <StatusMessage tone="success" live>
                  {saved}
                </StatusMessage>
              )}

              {/*
            #670: the workout's name and *Save workout* come BEFORE the
            form that adds a block (the workout itself follows that form
            since #4542), so the pane's one primary is on screen on
            arrival on a landscape tablet — below the block form it was 72 px
            under the fold there. The sentence about targets goes with the
            form whose boxes take them, and not above the name box: on a
            phone's one pane it put the first control under the fold on the
            CI runner's fonts.
          */}
              {/*
            Every form here is named: #670's audit of a populated screen —
            the first, since the route loop renders it with no store — found
            three unnamed forms, which a landmark list cannot tell apart.
          */}
              <form aria-label="Add a block" onSubmit={onAddBlock}>
                {/* #1013: what a block does to the trainer is the section's one line;
                why targets are a percentage is its help. */}
                <SectionHeading
                  level={3}
                  help={
                    <p>
                      Targets are a percentage of your own threshold power, so the same workout
                      works whatever shape you are in. A heart-rate hold starts at its starting
                      target and moves it, never above its ceiling, to keep your heart rate in the
                      range you choose.
                    </p>
                  }
                >
                  Add a block
                </SectionHeading>
                <p>A free-ride block releases the trainer instead of holding a target.</p>
                {/* #3671: the fields on one grid, each its label over its box, in
                    DOM order, so reading and tab order are the visual order. */}
                <div className="oyl-form-grid">
                  <div className="oyl-form-grid__field">
                    <label htmlFor="block-kind">Kind</label>
                    <select
                      className="oyl-input oyl-input--block"
                      id="block-kind"
                      name="kind"
                      value={draft.kind}
                      onChange={(event) =>
                        setDraft({ ...draft, kind: event.target.value as BlockDraft['kind'] })
                      }
                    >
                      {BLOCK_KINDS.map((entry) => (
                        <option key={entry.kind} value={entry.kind}>
                          {entry.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="oyl-form-grid__field">
                    <label htmlFor="block-minutes">
                      {draft.kind === 'intervals' ? 'Hard interval, minutes' : 'Minutes'}
                    </label>
                    <Stepper name="minutes" step={1} min={1}>
                      <input
                        className="oyl-input"
                        id="block-minutes"
                        name="minutes"
                        type="text"
                        inputMode="decimal"
                        value={draft.minutes}
                        onChange={(event) => setDraft({ ...draft, minutes: event.target.value })}
                      />
                    </Stepper>
                  </div>
                  {needsTarget ? (
                    <div className="oyl-form-grid__field">
                      <label htmlFor="block-percent">
                        {draft.kind === 'ramp' || draft.kind === 'heart-rate-hold'
                          ? 'Starting target, % of threshold'
                          : draft.kind === 'intervals'
                            ? 'Hard target, % of threshold'
                            : 'Target, % of threshold'}
                      </label>
                      <Stepper name="target percentage" step={5} min={0}>
                        <input
                          className="oyl-input"
                          id="block-percent"
                          name="percent"
                          type="text"
                          inputMode="decimal"
                          value={draft.percent}
                          onChange={(event) => setDraft({ ...draft, percent: event.target.value })}
                        />
                      </Stepper>
                    </div>
                  ) : null}
                  {draft.kind === 'ramp' ? (
                    <div className="oyl-form-grid__field">
                      <label htmlFor="block-to-percent">Finishing target, % of threshold</label>
                      <Stepper name="finishing target percentage" step={5} min={0}>
                        <input
                          className="oyl-input"
                          id="block-to-percent"
                          name="toPercent"
                          type="text"
                          inputMode="decimal"
                          value={draft.toPercent}
                          onChange={(event) =>
                            setDraft({ ...draft, toPercent: event.target.value })
                          }
                        />
                      </Stepper>
                    </div>
                  ) : null}
                  {draft.kind === 'intervals' ? (
                    <>
                      <div className="oyl-form-grid__field">
                        <label htmlFor="block-repeats">How many times</label>
                        <Stepper name="number of repeats" step={1} min={1}>
                          <input
                            className="oyl-input"
                            id="block-repeats"
                            name="repeats"
                            type="text"
                            inputMode="numeric"
                            value={draft.repeats}
                            onChange={(event) =>
                              setDraft({ ...draft, repeats: event.target.value })
                            }
                          />
                        </Stepper>
                      </div>
                      <div className="oyl-form-grid__field">
                        <label htmlFor="block-easy-minutes">Recovery, minutes</label>
                        <Stepper name="recovery minutes" step={1} min={1}>
                          <input
                            className="oyl-input"
                            id="block-easy-minutes"
                            name="easyMinutes"
                            type="text"
                            inputMode="decimal"
                            value={draft.easyMinutes}
                            onChange={(event) =>
                              setDraft({ ...draft, easyMinutes: event.target.value })
                            }
                          />
                        </Stepper>
                      </div>
                      <div className="oyl-form-grid__field">
                        <label htmlFor="block-easy-percent">Recovery target, % of threshold</label>
                        <Stepper name="recovery target percentage" step={5} min={0}>
                          <input
                            className="oyl-input"
                            id="block-easy-percent"
                            name="easyPercent"
                            type="text"
                            inputMode="decimal"
                            value={draft.easyPercent}
                            onChange={(event) =>
                              setDraft({ ...draft, easyPercent: event.target.value })
                            }
                          />
                        </Stepper>
                      </div>
                    </>
                  ) : null}
                  {draft.kind === 'heart-rate-hold' ? (
                    <>
                      <div className="oyl-form-grid__field">
                        <label htmlFor="block-ceiling-percent">Ceiling, % of threshold</label>
                        <Stepper name="ceiling percentage" step={5} min={0}>
                          <input
                            className="oyl-input"
                            id="block-ceiling-percent"
                            name="ceilingPercent"
                            type="text"
                            inputMode="decimal"
                            value={draft.ceilingPercent}
                            onChange={(event) =>
                              setDraft({ ...draft, ceilingPercent: event.target.value })
                            }
                          />
                        </Stepper>
                      </div>
                      <div className="oyl-form-grid__field">
                        <label htmlFor="block-low-bpm">Heart rate from, bpm</label>
                        <Stepper name="bottom of the heart-rate range" step={1} min={0}>
                          <input
                            className="oyl-input"
                            id="block-low-bpm"
                            name="lowBpm"
                            type="text"
                            inputMode="numeric"
                            value={draft.lowBpm}
                            onChange={(event) => setDraft({ ...draft, lowBpm: event.target.value })}
                          />
                        </Stepper>
                      </div>
                      <div className="oyl-form-grid__field">
                        <label htmlFor="block-high-bpm">Heart rate to, bpm</label>
                        <Stepper name="top of the heart-rate range" step={1} min={0}>
                          <input
                            className="oyl-input"
                            id="block-high-bpm"
                            name="highBpm"
                            type="text"
                            inputMode="numeric"
                            value={draft.highBpm}
                            onChange={(event) =>
                              setDraft({ ...draft, highBpm: event.target.value })
                            }
                          />
                        </Stepper>
                      </div>
                    </>
                  ) : null}
                  <div className="oyl-form-grid__field oyl-form-grid__field--wide">
                    <label htmlFor="block-label">Label, optional</label>
                    <input
                      className="oyl-input oyl-input--block"
                      id="block-label"
                      name="label"
                      type="text"
                      value={draft.label}
                      onChange={(event) => setDraft({ ...draft, label: event.target.value })}
                    />
                  </div>
                </div>
                {/* #1165: the refusal beside the button that was pressed. */}
                {blockRefusal === undefined ? null : (
                  <StatusMessage tone="warning" live>
                    {blockRefusal.message}
                  </StatusMessage>
                )}
                <Button variant="secondary" type="submit">
                  Add block
                </Button>
                {/* #4542: where the block went, AFTER the button so its line
                    moves nothing above the finger that pressed it. The live
                    region is mounted from load and empty, so it says and shows
                    nothing until an add: an announcement is only guaranteed for
                    a change INSIDE a region that already exists, and WebKit
                    (VoiceOver) is the least forgiving of one inserted already
                    holding its words. Only the line inside it is swapped, keyed
                    by the add, so each add is a new node and the same words
                    ("Block 2 added" after a removal and another add) are
                    announced again. */}
                <div role="status" data-oyl-block-added-region="">
                  {added === undefined ? null : (
                    <p key={added.turn} className="oyl-muted" data-oyl-block-added="">
                      Block {String(added.position)} added
                    </p>
                  )}
                </div>
              </form>

              {/*
            #4542: "This workout", its profile and its block list come AFTER
            the form that adds a block, so nothing a block changes is above
            *Add block*: the first block (and every later one) moves nothing
            under the finger that pressed it, whatever the block's words, the
            width or the text size. Above the form, a row's words that wrapped,
            a summary that wrapped under the heading or a zone key taller than
            the empty sentence each moved the form, up to 252 px at 200 % text.
          */}
              <div className="oyl-builder-head">
                <h3>This workout</h3>
                {summary === undefined ? null : <p className="oyl-muted">{summary}</p>}
              </div>
              {/*
            #1050: the chart goes BELOW *Save workout*, for the saved
            workout's reason above (#1043): drawn above the form it moved the
            builder's one primary down by its 6rem. #3671: and it is always
            there, so the first block fills a frame rather than inserting one.
          */}
              <BuilderProfile blocks={blocks} />
              {/*
            #3671: the blocks as rows: number, kind, the domain's own words for
            the block, and *Remove*. The words are never cut (#4542): they
            take the row's second line wherever the list is narrow.
          */}
              <div className="oyl-builder-blocks">
                {blocks.length === 0 ? null : (
                  <ol className="oyl-builder-blocks__list">
                    {blocks.map((block, index) => (
                      <li
                        key={`${block.kind}-${String(index)}`}
                        className="oyl-builder-blocks__row"
                      >
                        <span className="oyl-builder-blocks__number">{String(index + 1)}</span>
                        <span className="oyl-builder-blocks__kind">
                          {BLOCK_KIND_WORDS[block.kind]}
                        </span>
                        <span className="oyl-builder-blocks__text">{blockText(block)}</span>
                        <Button
                          variant="secondary"
                          type="button"
                          onClick={() => {
                            onRemoveBlock(index);
                          }}
                        >
                          Remove block {String(index + 1)}
                        </Button>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </div>

            {/*
              #3649: a rarely used action, so a closed disclosure under the
              builder rather than a section beside it. Closed on every visit
              and not remembered. Its summary is plain text, since a heading
              may not sit in one, and the ⓘ's sentence is a paragraph inside,
              since a disclosure may not sit in a disclosure. The sentence that
              the file stays on this device goes with the picker it is about,
              so it is on screen whenever the picker is. Open while an import's
              result is shown, so that result and its live region are drawn.
            */}
            <details
              className="oyl-details oyl-workout-import"
              open={fileFault !== undefined || fileNote !== undefined}
            >
              <summary>Import a workout file</summary>
              <p>
                A workout file written by On Your Left. The file is read on this device and never
                sent anywhere.
              </p>
              <p>Files from other training apps are not read yet.</p>
              <form aria-label="Import a workout" onSubmit={(event) => void onImport(event)}>
                <p>
                  <label htmlFor="workout-file" id="workout-file-label">
                    Workout file
                  </label>
                  <FileDrop hint="Or drop a workout file here" labelId="workout-file-label">
                    <input
                      id="workout-file"
                      name="file"
                      type="file"
                      accept=".json,application/json"
                    />
                  </FileDrop>
                </p>
                <Button variant="secondary" type="submit">
                  Import workout
                </Button>
              </form>

              {fileFault === undefined ? null : (
                <StatusMessage tone="warning" live>
                  {fileFault}
                </StatusMessage>
              )}
              {fileNote === undefined ? null : (
                <StatusMessage tone="success" live>
                  {fileNote}
                </StatusMessage>
              )}
            </details>
          </div>
        )
      }
    />
  );
}

/**
 * The two lists the list pane can show — #2304: the rider's own, or the
 * built-ins. Links, as the section tabs are (`AppShell.tsx` §`SectionNav`),
 * because each list is an address: Back, a reload and a shared link keep it.
 * Drawn as those tabs, and the current one is told the same ways — filled,
 * bold and underlined — with `aria-current="true"`, since it is a choice of
 * list on one page rather than a page of its own.
 */
function ListSwitch({ shown }: { readonly shown: WorkoutsList }): JSX.Element {
  return (
    <nav aria-label="Which workouts" className="oyl-list-switch">
      <ul className="oyl-subnav-list">
        <li>
          <a
            className="oyl-subnav-link"
            href={hrefForSavedWorkouts()}
            aria-current={shown === 'saved' ? 'true' : undefined}
          >
            Your workouts
          </a>
        </li>
        <li>
          <a
            className="oyl-subnav-link"
            href={hrefForWorkouts({})}
            aria-current={shown === 'built-in' ? 'true' : undefined}
          >
            Built-in workouts
          </a>
        </li>
      </ul>
    </nav>
  );
}

/**
 * A button's one word, named with the workout it acts on: *Ride it* reads as
 * "Ride it: Tempo". ⚠️ The whole name is one hidden string (#4663): with only
 * its end hidden, the browser puts a space between the two parts, because the
 * hidden one is positioned, and it was read as "Ride it : Tempo". It still
 * begins with the word on the button (WCAG 2.2 SC 2.5.3).
 */
function ActionOn({
  action,
  name,
}: {
  readonly action: string;
  readonly name: string;
}): JSX.Element {
  return (
    <>
      <span aria-hidden="true">{action}</span>
      <span className="oyl-visually-hidden">{`${action}: ${name}`}</span>
    </>
  );
}

/** The hardest target in words, or that there is none. */
function hardestText(row: WorkoutRow): string {
  return row.hardestPercent === undefined
    ? 'No target'
    : `${String(row.hardestPercent)}% of threshold`;
}
