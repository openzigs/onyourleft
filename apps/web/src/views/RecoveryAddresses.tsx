// SPDX-License-Identifier: AGPL-3.0-or-later

import { useId, useState, type JSX } from 'react';

import { Button } from '../design/Button';
import { KeptVisible } from '../design/KeptVisible';
import { StatusMessage } from '../design/StatusMessage';
import { formatDay } from '../instance/account-change-notices';
import type {
  AddressOutcome,
  DevicesOutcome,
  InstancePort,
  RecoveryAddress,
} from '../instance/instance-port';
import { HOLD_TEXT, heldUntilText, TYPE_THE_CODE_TEXT } from '../instance/recovery-review';
import { LOSING_THE_KEY_TEXT } from './RecoveryCodes';

/**
 * **Recovery addresses, and the one-device nudge** — #3742, on the Instance
 * screen once signed in: the addresses as a part of *Your devices on this
 * instance*, under its own `h3`, since both are the ways into the account.
 *
 * An address is given, confirmed with the code mailed to it, and cleared,
 * through the instance's existing routes (ADR 0047 D-8), each sealed. The list
 * is the one `GET /v1/auth/devices` answers beside the devices, so after each
 * change the screen reads it back rather than drawing what it sent.
 *
 * The nudge is for the rider who would lose the account with this device: one
 * device and no address. It stays on the screen at every visit until the
 * rider sets it aside, and that is kept on this device for this account.
 *
 * ⚠️ **Every sentence here is DRAFT wording for the owner to approve.**
 */
export const RECOVERY_ADDRESSES_TEXT = {
  heading: 'Recovery addresses',
  lead: 'This server mails a code to a recovery address if you lose every device. You can have two.',
  none: 'You have no recovery address: an email address this server mails a code to if you lose every device.',
  recovers: (address: string) => `${address} can recover your account.`,
  add: 'Add a recovery address',
  sent:
    'The address is sent sealed to this server alone, which keeps it with your account and ' +
    'mails a code to it.',
  /**
   * #3509, ADR 0105 D-2.6: an address is a way into the account, and the app
   * says so where one is added.
   */
  mailboxSignsIn:
    'Whoever can read the mail at an address you add can sign in to your account on a new ' +
    'device, so add only an address you alone read.',
  addressLabel: 'Email address',
  send: 'Mail me a code',
  codeLabel: 'The code from the mail',
  confirm: 'Confirm the address',
  confirmed: 'The address is added.',
  stepUpLabel: (address: string) => `One of your recovery codes, to clear ${address}`,
  clear: (address: string) => `Clear ${address}`,
  cleared: 'The address is cleared.',
  /**
   * #3753: a first-week address that another of the rider's devices gave. In
   * its first week only that device clears it, and revoking that device
   * clears it too (ADR 0047 D-8).
   */
  givenElsewhere:
    'Another of your devices gave this address. Until its first week ends, only that device ' +
    'can clear it, and revoking that device, under Your devices on this instance, clears it too.',
  /** #3753: one given before the instance kept which device gave it. */
  givenUnknown:
    'This device did not give this address, so it cannot clear it in its first week. Once that ' +
    'week ends, clear it here with one of your recovery codes.',
} as const;

export const RECOVERY_NUDGE_TEXT = {
  label: 'Only this device',
  lead:
    'Only this device can sign in to your account here, and you have no recovery address. Add ' +
    'another of your devices with “Add another device”, or add a recovery address below.',
  dismiss: 'Hide this',
} as const;

/**
 * Whether the rider would lose the account with this device: one device left,
 * and no address that recovers — one in its first week recovers nothing yet
 * (#3753), so it does not set the nudge aside.
 */
export function needsRecoveryNudge(devices: DevicesOutcome | undefined): boolean {
  if (devices?.kind !== 'listed') return false;
  const active = devices.devices.filter((device) => device.revokedAt === null);
  const recovering = devices.addresses.filter((address) => address.heldUntil === null);
  return active.length <= 1 && recovering.length === 0;
}

export function RecoveryNudge({
  port,
  devices,
}: {
  readonly port: InstancePort;
  readonly devices: DevicesOutcome | undefined;
}): JSX.Element | null {
  const [dismissed, setDismissed] = useState(() => port.recoveryNudgeDismissed());
  if (dismissed || !needsRecoveryNudge(devices)) return null;
  return (
    <StatusMessage tone="warning" label={RECOVERY_NUDGE_TEXT.label}>
      {RECOVERY_NUDGE_TEXT.lead} {LOSING_THE_KEY_TEXT}{' '}
      <Button
        variant="secondary"
        onClick={() => {
          port.dismissRecoveryNudge();
          setDismissed(true);
        }}
      >
        {RECOVERY_NUDGE_TEXT.dismiss}
      </Button>
    </StatusMessage>
  );
}

/** Where a refusal or a confirmation is said: under the control that was pressed. */
type SaidAt = 'add' | 'confirm' | 'cleared' | `clear ${string}`;

function AddressRow({
  address,
  thisDeviceKey,
  busy,
  said,
  onClear,
}: {
  readonly address: RecoveryAddress;
  /** This device's key, as the device list names it; `undefined` when it does not. */
  readonly thisDeviceKey: string | undefined;
  readonly busy: boolean;
  /** A refusal of this row's clear, said under its button. */
  readonly said: JSX.Element | null;
  readonly onClear: (recoveryCode: string) => void;
}): JSX.Element {
  const codeId = useId();
  const [code, setCode] = useState('');
  const established = address.heldUntil === null;
  // #3753: in its first week only the device that gave it clears it (the
  // instance answers `step_up_required` to any other, whatever is sent), so
  // another device is told what is true rather than offered a press that fails.
  const givenHere = established || address.boundByKey === thisDeviceKey;
  return (
    <li>
      <p>
        {established
          ? RECOVERY_ADDRESSES_TEXT.recovers(address.address)
          : heldUntilText(address.address, formatDay(address.heldUntil ?? 0))}
      </p>
      {givenHere ? null : (
        <p>
          {address.boundByKey === null
            ? RECOVERY_ADDRESSES_TEXT.givenUnknown
            : RECOVERY_ADDRESSES_TEXT.givenElsewhere}
        </p>
      )}
      {givenHere ? (
        <form
          className="oyl-connect__form"
          aria-label={RECOVERY_ADDRESSES_TEXT.clear(address.address)}
          onSubmit={(event) => {
            event.preventDefault();
            onClear(code);
          }}
        >
          {/* One past its first week is cleared only with a step-up (ADR 0047 D-8). */}
          {established ? (
            <p className="oyl-connect__field">
              <label htmlFor={codeId}>{RECOVERY_ADDRESSES_TEXT.stepUpLabel(address.address)}</label>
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
                }}
              />
            </p>
          ) : null}
          <Button type="submit" variant="secondary" disabled={busy}>
            {RECOVERY_ADDRESSES_TEXT.clear(address.address)}
          </Button>
          {said}
        </form>
      ) : null}
    </li>
  );
}

export function RecoveryAddressesPanel({
  port,
  devices,
  onChange,
}: {
  readonly port: InstancePort;
  readonly devices: DevicesOutcome | undefined;
  /** An address was added or cleared: the screen reads the list back. */
  readonly onChange: () => void;
}): JSX.Element {
  const headingId = useId();
  const addressId = useId();
  const codeId = useId();
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  /** An address was given and its mailed code is awaited. */
  const [awaiting, setAwaiting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<
    { readonly at: SaidAt; readonly tone: 'success' | 'danger'; readonly text: string } | undefined
  >(undefined);

  /** Send one change; a refusal is said at `at`, and a success at `doneAt`, with `done`. */
  async function send(
    at: SaidAt,
    press: () => Promise<AddressOutcome>,
    done?: { readonly at: SaidAt; readonly text: string },
  ): Promise<boolean> {
    setBusy(true);
    setSaid(undefined);
    const outcome = await press();
    setBusy(false);
    if (outcome.kind === 'refused') {
      setSaid({ at, tone: 'danger', text: outcome.text });
      return false;
    }
    if (done !== undefined) setSaid({ at: done.at, tone: 'success', text: done.text });
    return true;
  }

  function saidAt(at: SaidAt): JSX.Element | null {
    return said?.at === at ? (
      <StatusMessage tone={said.tone} live>
        {said.text}
      </StatusMessage>
    ) : null;
  }

  const addresses = devices?.kind === 'listed' ? devices.addresses : undefined;
  const thisDeviceKey =
    devices?.kind === 'listed'
      ? devices.devices.find((device) => device.thisDevice)?.publicKey
      : undefined;

  return (
    <section className="oyl-recovery-addresses" aria-labelledby={headingId}>
      <h3 id={headingId}>{RECOVERY_ADDRESSES_TEXT.heading}</h3>
      {/* #3742: what uninstalling costs is never tucked away. */}
      <KeptVisible>
        <p>{LOSING_THE_KEY_TEXT}</p>
      </KeptVisible>
      {/* One short line (#1013): what an address is, or that there is none. */}
      <p>{addresses?.length === 0 ? RECOVERY_ADDRESSES_TEXT.none : RECOVERY_ADDRESSES_TEXT.lead}</p>
      {addresses === undefined || addresses.length === 0 ? null : (
        <ul>
          {addresses.map((each) => (
            <AddressRow
              key={each.address}
              address={each}
              thisDeviceKey={thisDeviceKey}
              busy={busy}
              said={saidAt(`clear ${each.address}`)}
              onClear={(recoveryCode) => {
                void send(
                  `clear ${each.address}`,
                  () => port.clearRecoveryAddress(each.address, recoveryCode),
                  { at: 'cleared', text: RECOVERY_ADDRESSES_TEXT.cleared },
                ).then((cleared) => {
                  if (cleared) onChange();
                });
              }}
            />
          ))}
        </ul>
      )}
      {saidAt('cleared')}
      <details className="oyl-details">
        <summary>{RECOVERY_ADDRESSES_TEXT.add}</summary>
        <p>{HOLD_TEXT}</p>
        <form
          className="oyl-connect__form"
          aria-label={RECOVERY_ADDRESSES_TEXT.add}
          onSubmit={(event) => {
            event.preventDefault();
            void send('add', () => port.addRecoveryAddress(address)).then((sent) => {
              if (sent) setAwaiting(true);
            });
          }}
        >
          <p className="oyl-connect__field">
            <label htmlFor={addressId}>{RECOVERY_ADDRESSES_TEXT.addressLabel}</label>
            <input
              className="oyl-input"
              id={addressId}
              type="email"
              inputMode="email"
              autoComplete="email"
              value={address}
              onChange={(event) => {
                setAddress(event.target.value);
              }}
            />
          </p>
          <p className="oyl-muted">{RECOVERY_ADDRESSES_TEXT.sent}</p>
          <p>{RECOVERY_ADDRESSES_TEXT.mailboxSignsIn}</p>
          <Button type="submit" variant="secondary" disabled={busy}>
            {RECOVERY_ADDRESSES_TEXT.send}
          </Button>
          {saidAt('add')}
        </form>
        {awaiting ? (
          <form
            className="oyl-connect__form"
            aria-label={RECOVERY_ADDRESSES_TEXT.confirm}
            onSubmit={(event) => {
              event.preventDefault();
              void send('confirm', () => port.confirmRecoveryAddress(code), {
                at: 'confirm',
                text: RECOVERY_ADDRESSES_TEXT.confirmed,
              }).then((confirmed) => {
                if (!confirmed) return;
                setAwaiting(false);
                setAddress('');
                setCode('');
                onChange();
              });
            }}
          >
            <p>{TYPE_THE_CODE_TEXT}</p>
            <p className="oyl-connect__field">
              <label htmlFor={codeId}>{RECOVERY_ADDRESSES_TEXT.codeLabel}</label>
              <input
                className="oyl-input"
                id={codeId}
                autoComplete="one-time-code"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                value={code}
                onChange={(event) => {
                  setCode(event.target.value);
                }}
              />
            </p>
            <Button type="submit" disabled={busy}>
              {RECOVERY_ADDRESSES_TEXT.confirm}
            </Button>
          </form>
        ) : null}
        {saidAt('confirm')}
      </details>
    </section>
  );
}
