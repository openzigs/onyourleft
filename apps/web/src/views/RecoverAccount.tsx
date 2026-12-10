// SPDX-License-Identifier: AGPL-3.0-or-later

import { useId, useState, type JSX } from 'react';

import { Button } from '../design/Button';
import { StatusMessage } from '../design/StatusMessage';
import type { InstancePort, RecoverOutcome } from '../instance/instance-port';

/**
 * **Recover my account** — #3742, on the Connect screen.
 *
 * A rider who has lost every device types one of the recovery codes they were
 * shown when they joined, with the server's card, and THIS device's key is
 * added to their account (`InstancePort.recover`, `POST /v1/auth/recover`,
 * sealed-only and signed by this device's own key). The card is what the
 * request is sealed to, so it is asked for here too: pasted, because the
 * Connect screen has ONE scan (#2828's ruling), and that one is the flow's.
 *
 * The disclosure draws its form only while it is open, so a rider who never
 * opens it meets one control — its summary — and the Connect flow's checks
 * of its own controls are not handed this one's.
 *
 * The full reset is offered beside the code: a rider who thinks someone else
 * may have their codes replaces them all in the same step, and the new ones
 * are shown once by the Instance screen's codes panel.
 *
 * A code mailed to a recovery address (ADR 0047 D-8) is not offered here
 * yet: no instance sends mail until #3508's mailer lands.
 *
 * ⚠️ **Every sentence here is DRAFT wording for the owner to approve.**
 */
export const RECOVER_TEXT = {
  summary: 'Recover my account',
  lead:
    'If you have lost every device that signs in to your account, this device can take its ' +
    'place. You need your server’s card — the code its setup page or whoever runs it gives ' +
    'you — and one of the recovery codes you were shown when you joined.',
  cardLabel: 'Your server’s card',
  codeLabel: 'One of your recovery codes',
  reset: 'Also replace all my recovery codes with new ones',
  resetHint:
    'Do this if someone else may have seen your codes. Your old codes stop working, every ' +
    'recovery address is cleared, and the new codes are shown once, here.',
  nothingSent: 'Nothing is sent until you press “Recover my account”.',
  button: 'Recover my account',
} as const;

export function RecoverAccount({
  port,
  onRecovered,
}: {
  readonly port: InstancePort;
  /**
   * What the recovery came to: signed in, or refused with new codes — the
   * instance replaced them, and only the sign-in after it failed — which the
   * screen must still show once.
   */
  readonly onRecovered: (outcome: RecoverOutcome) => void;
}): JSX.Element {
  const cardId = useId();
  const codeId = useId();
  const resetHintId = useId();
  const [open, setOpen] = useState(false);
  const [card, setCard] = useState('');
  const [code, setCode] = useState('');
  const [reset, setReset] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | undefined>(undefined);

  async function recover(): Promise<void> {
    setBusy(true);
    setRefusal(undefined);
    const outcome = await port.recover(card, code, reset);
    setBusy(false);
    if (outcome.kind === 'refused') setRefusal(outcome.text);
    if (outcome.kind === 'connected' || outcome.recoveryCodes !== undefined) onRecovered(outcome);
  }

  return (
    <details
      className="oyl-details oyl-recover"
      open={open}
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
    >
      <summary>{RECOVER_TEXT.summary}</summary>
      {open ? (
        <>
          <p>{RECOVER_TEXT.lead}</p>
          <form
            className="oyl-connect__form"
            aria-label={RECOVER_TEXT.summary}
            onSubmit={(event) => {
              event.preventDefault();
              void recover();
            }}
          >
            <p className="oyl-connect__field">
              <label htmlFor={cardId}>{RECOVER_TEXT.cardLabel}</label>
              <textarea
                className="oyl-input oyl-instance__card-box"
                id={cardId}
                rows={3}
                spellCheck={false}
                autoCapitalize="off"
                autoComplete="off"
                value={card}
                onChange={(event) => {
                  setCard(event.target.value);
                  setRefusal(undefined);
                }}
              />
            </p>
            <p className="oyl-connect__field">
              <label htmlFor={codeId}>{RECOVER_TEXT.codeLabel}</label>
              <input
                className="oyl-input"
                id={codeId}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                value={code}
                onChange={(event) => {
                  setCode(event.target.value);
                  setRefusal(undefined);
                }}
              />
            </p>
            <p>
              <label>
                <input
                  type="checkbox"
                  aria-describedby={resetHintId}
                  checked={reset}
                  onChange={(event) => {
                    setReset(event.target.checked);
                  }}
                />{' '}
                {RECOVER_TEXT.reset}
              </label>
            </p>
            <p className="oyl-muted" id={resetHintId}>
              {RECOVER_TEXT.resetHint}
            </p>
            <p className="oyl-muted">{RECOVER_TEXT.nothingSent}</p>
            <Button type="submit" disabled={busy}>
              {RECOVER_TEXT.button}
            </Button>
            {refusal === undefined ? null : (
              <StatusMessage tone="danger" label="Not recovered" live>
                {refusal}
              </StatusMessage>
            )}
          </form>
        </>
      ) : null}
    </details>
  );
}
