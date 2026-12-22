// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What a write-up's job sent a hosted service, on the ride's page** —
 * [#1741](https://github.com/openzigs/onyourleft/issues/1741),
 * [ADR 0046](../../../../docs/adr/0046-ai-analysis-on-the-riders-instance-as-a-tool-calling-agent.md)
 * D-10 and D-12.
 *
 * Beside a saved write-up (`detail/RideWriteUpSection.tsx`):
 *
 * | The write-up | What is rendered |
 * |---|---|
 * | written by the instance's own model | {@link SENT_NOTHING_LOCAL}: nothing was sent to a service, and nothing is asked |
 * | written by a service, with the job's id | a button; pressed, the instance is asked for the record, and each request is shown |
 * | … whose job sent nothing | {@link SENT_NOTHING_HOSTED} |
 * | … whose job the instance no longer keeps | {@link SENT_RECORD_GONE} |
 * | … whose record could not be read | {@link SENT_RECORD_UNREADABLE}, and the button again |
 * | written by a service, saved before #1741 | {@link SENT_RECORD_NOT_KEPT} |
 *
 * Nothing is asked of the instance until the rider presses the button: the
 * page opening sends nothing (ADR 0035 D-8's "nothing until you press").
 *
 * ## Text, and only text
 *
 * Everything the record holds is the rider's own ride and history, masked, and
 * a model's words — untrusted. Each part reaches the DOM as one React text
 * child, escaped; there is no `dangerouslySetInnerHTML`, no link and no
 * element built from it (ADR 0029 D-8).
 */

import { useState, type JSX } from 'react';

import type { RideWriteUpSourceRecord } from '@onyourleft/store';

import type { InstanceAnalysisPort } from './instance-analysis-port';
import type { SentPart, SentRecord } from './instance-job';

/** The button that asks the instance for the record. */
export const SENT_RECORD_SHOW = 'Show what was sent to the service';
/** While it is asked. */
export const SENT_RECORD_READING = 'Asking your instance what was sent…';
/** A write-up the instance's own model wrote. */
export const SENT_NOTHING_LOCAL =
  'Nothing of this ride was sent to a service for this write-up: the model on your instance wrote it.';
/** A hosted job whose record holds no request. */
export const SENT_NOTHING_HOSTED = 'Nothing was sent to a service for this write-up.';
/** The instance keeps no such job of the rider's now. */
export const SENT_RECORD_GONE =
  'Your instance no longer keeps a record of what was sent for this write-up.';
/** No answer, or one this device cannot read. */
export const SENT_RECORD_UNREADABLE =
  'What was sent could not be read from your instance. Try again when it can be reached.';
/** A hosted write-up saved before the record was kept. */
export const SENT_RECORD_NOT_KEPT =
  'This write-up was saved before your instance kept a record of what it sent.';
/** Above the requests: what the record is, and what it leaves out. */
export const SENT_RECORD_LEAD =
  'This is what your instance sent the service, after masking, request by request. The side camera’s figures, where they were sent, are not kept in the record, which says only that they were.';

/** Who a part is from, in words. */
export const SENT_PART_LABEL: Readonly<Record<SentPart['from'], string>> = {
  instructions: 'The app’s instructions to the model',
  ride: 'Your ride, and what the model was asked',
  // Heads a marker, not words (#4193): the instance keeps none of the
  // model's replies. Draft wording, the owner's to approve.
  model: 'The model’s earlier reply',
  tool: 'What a tool answered',
};

/** One request's heading: its place, and when it was sent, in the rider's own time. */
export function sentRequestHeading(index: number, at: number): string {
  const when = new Date(at).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'medium',
  });
  // Lower case: `camera/analysis-boundary.test.ts` reads a capital `Request` as the HTTP type.
  return `Sent ${when}: request ${String(index + 1)}`;
}

function partLabel(part: SentPart): string {
  const label = SENT_PART_LABEL[part.from];
  if (part.tool === undefined) return label;
  return part.from === 'model' ? `The model asked for ${part.tool}` : `${label}: ${part.tool}`;
}

function Requests({ record }: { readonly record: Extract<SentRecord, { kind: 'record' }> }) {
  if (record.source === 'instance-local' || record.requests.length === 0) {
    return (
      <p className="oyl-muted" role="status">
        {record.source === 'instance-local' ? SENT_NOTHING_LOCAL : SENT_NOTHING_HOSTED}
      </p>
    );
  }
  return (
    <div>
      <p className="oyl-muted">{SENT_RECORD_LEAD}</p>
      <ol>
        {record.requests.map((request, index) => (
          <li key={`${String(request.at)}-${String(index)}`}>
            <h4>{sentRequestHeading(index, request.at)}</h4>
            {request.parts.map((part, partIndex) => (
              <div key={String(partIndex)}>
                <p>
                  <strong>{partLabel(part)}</strong>
                </p>
                {part.text === '' ? undefined : (
                  <p className="oyl-write-up__section">{part.text}</p>
                )}
              </div>
            ))}
          </li>
        ))}
      </ol>
    </div>
  );
}

export interface SentRecordSectionProps {
  /** The rider's instance. Absent: a browser that cannot hold a sign-in, and nothing is offered. */
  readonly instance: InstanceAnalysisPort | undefined;
  readonly source: RideWriteUpSourceRecord;
  /** The job that wrote the write-up, when the device kept its id (#1741). */
  readonly jobId: string | undefined;
}

export function SentRecordSection({
  instance,
  source,
  jobId,
}: SentRecordSectionProps): JSX.Element | null {
  const [shown, setShown] = useState<SentRecord | 'reading' | undefined>(undefined);
  if (source === 'instance-local') {
    return <p className="oyl-muted">{SENT_NOTHING_LOCAL}</p>;
  }
  if (source !== 'instance-hosted') return null;
  if (jobId === undefined) return <p className="oyl-muted">{SENT_RECORD_NOT_KEPT}</p>;
  if (instance === undefined) return null;

  const read = (): void => {
    setShown('reading');
    instance.sentRecord(jobId).then(setShown, () => {
      setShown({ kind: 'unreadable' });
    });
  };

  if (shown === 'reading') {
    return (
      <p className="oyl-muted" role="status">
        {SENT_RECORD_READING}
      </p>
    );
  }
  if (shown?.kind === 'record') return <Requests record={shown} />;
  if (shown?.kind === 'gone') {
    return (
      <p className="oyl-muted" role="status">
        {SENT_RECORD_GONE}
      </p>
    );
  }
  return (
    <div className="oyl-write-up__controls">
      {shown?.kind === 'unreadable' ? (
        <p className="oyl-muted" role="status">
          {SENT_RECORD_UNREADABLE}
        </p>
      ) : undefined}
      <button type="button" className="oyl-button" onClick={read}>
        {SENT_RECORD_SHOW}
      </button>
    </div>
  );
}
