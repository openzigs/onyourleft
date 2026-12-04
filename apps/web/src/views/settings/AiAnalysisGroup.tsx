// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Settings → AI analysis — #3642: the words masked before anything is sent to a
 * model (#839), and the goals and documents a write-up reads (#836). Offered
 * only where an instance is (#1780): AI analysis runs only on one (ADR 0046
 * D-1), so where none is offered `./groups.ts` lists no such group and its
 * address says there is no settings group there.
 *
 * #3646: ADR 0040 D-11's disclosure is drawn **once**, above every control
 * it governs, where the goals box and the documents panel each drew it under
 * themselves. Both are told `disclosure="above"`, so each names that one as
 * its control's description. It stands after Words to mask, not under the
 * group's heading as the issue drew it: its 155 words above the masking box
 * put the group's first control 469 to 534 px below the fold on a phone
 * (`browser/controls-first.browser.spec.ts`, which no group may pass behind
 * kept-visible text), and it speaks of what the rider writes in the two boxes
 * below it. Words to mask keeps its own two kept-visible paragraphs.
 */

import type { JSX } from 'react';

import { GOALS_KEY, MAXIMUM_GOALS_CHARACTERS } from '@onyourleft/store';

import { MaskedWordsPanel } from '../../athlete/MaskedWordsPanel';
import { DocumentsPanel } from '../../rider-text/DocumentsPanel';
import { RiderTextBox } from '../../rider-text/RiderTextBox';
import {
  RIDER_TEXT_DISCLOSURE_ID,
  RiderTextDisclosure,
} from '../../rider-text/RiderTextDisclosure';
import { GOALS_WORDS } from '../../rider-text/words';
import type { SettingsViewProps } from '../SettingsView';
import { useInstanceState } from './ServerAndStorageGroup';

/**
 * Said under the group's heading while no server is connected — #3646: what
 * the group is for, and where the analysis it feeds runs. ⚠️ Draft wording for
 * the owner.
 */
export const AI_ANALYSIS_NEEDS_A_SERVER =
  'Used by the ride analysis, which runs on a server you connect to.';

/** What the AI analysis group is handed. */
export type AiAnalysisGroupProps = Pick<
  SettingsViewProps,
  'maskedWords' | 'riderText' | 'instance'
>;

/** Settings → AI analysis: Words to mask, Goals and notes, Documents for the analysis. */
export function AiAnalysisGroup({
  maskedWords,
  riderText,
  instance,
}: AiAnalysisGroupProps): JSX.Element {
  const state = useInstanceState(instance);
  return (
    <>
      {state?.kind === 'not-connected' ? (
        <p className="oyl-muted">{AI_ANALYSIS_NEEDS_A_SERVER}</p>
      ) : null}

      <MaskedWordsPanel port={maskedWords} />

      {/* #3646: once, above the two controls it governs, and visible. */}
      <RiderTextDisclosure id={RIDER_TEXT_DISCLOSURE_ID} />

      <RiderTextBox
        port={riderText}
        kind="goal"
        textKey={GOALS_KEY}
        maximum={MAXIMUM_GOALS_CHARACTERS}
        words={GOALS_WORDS}
        headingLevel={3}
        disclosure="above"
      />

      <DocumentsPanel port={riderText} disclosure="above" />
    </>
  );
}
