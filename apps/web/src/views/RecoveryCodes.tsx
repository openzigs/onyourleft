// SPDX-License-Identifier: AGPL-3.0-or-later

import { useId, useState, type JSX } from 'react';

import type * as Mobile from '@onyourleft/mobile';

import { Button } from '../design/Button';
import { KeptVisible } from '../design/KeptVisible';
import { StatusMessage } from '../design/StatusMessage';
import { KEEP_CODES_ON_PAPER_TEXT, typedCode } from '../instance/recovery-review';
import { platformCapacitor, shellKind, type CapacitorGlobal } from '../support/capacitor';
import {
  NOT_SAVED,
  platformFileSaver,
  trySave,
  type SaveOutcome,
  type SaveSaid,
} from '../transfer/save-file';
import { SaveMessage } from '../transfer/SaveMessage';
import type { SaveFile } from '../transfer/store-port';

/**
 * **The recovery codes, made hard to lose** — #3742.
 *
 * The codes are shown once, when the instance answers them: at the sign-in
 * that registered the athlete, or at a recovery with the full reset. They
 * live only in this screen's state — never in the device's storage, where
 * anybody holding the phone could read them beside the key they replace —
 * so before #3742 a rider who closed the screen without writing them down
 * had lost them. Now the panel offers **Copy**, **Save to a file** and, where
 * the platform has one, **Share**, and it is dismissed only once the rider
 * has typed one of the codes back: a code they can type back is one they
 * have kept somewhere.
 *
 * ⚠️ **Every sentence here is DRAFT wording for the owner to approve.**
 */

/** The recovery codes, shown once — ruling Q1 of 2026-09-28. */
export const RECOVERY_CODES_LEAD =
  'Write these recovery codes down and keep them somewhere safe. Each one adds a new device to ' +
  'your account once, if you ever lose every device you have. They are shown only now.';

/**
 * What uninstalling costs, said plainly (#3742): the device key lives only in
 * this app's storage, and Android's backup does not copy it.
 */
export const LOSING_THE_KEY_TEXT =
  'Uninstalling this app or clearing its data deletes this device’s key. Your account on this ' +
  'server is then lost, unless you have your recovery codes, another of your devices on the ' +
  'account, or a recovery address.';

export const RECOVERY_CODES_TEXT = {
  heading: 'Your recovery codes',
  copy: 'Copy',
  copied: 'Copied. Paste them somewhere only you can read, away from this device.',
  /** iOS only (#3788): the shell's pasteboard copy expires after `SensitiveClipboardPlugin.lifetime`, 120 s. Owner-approved 2026-12-11. */
  copiedExpiring:
    'Copied. Paste them somewhere only you can read, away from this device. The copy clears ' +
    'itself after two minutes.',
  notCopied:
    'This device would not copy them. Select them and copy them yourself, or write them down.',
  save: 'Save to a file',
  saved: 'Saved to a file. Move it somewhere away from this device.',
  /** #5068: said for a save the rider left, and for one that failed. */
  notSaved: 'The codes were not saved to a file. Try again, copy them, or write them down.',
  share: 'Share',
  typeBackLabel: 'Type one of the codes, to show you have kept them',
  typeBackWrong: 'That is not one of the codes above. Type one exactly as it is shown.',
  done: 'I have written them down',
  fileName: 'on-your-left-recovery-codes.txt',
  fileHeading: (origin: string | undefined) =>
    origin === undefined
      ? 'On Your Left recovery codes'
      : `On Your Left recovery codes for the server at ${origin}`,
} as const;

/** What the panel hands the platform: the codes as text, copied, saved or shared. */
export interface CodesOut {
  copy(text: string): Promise<void>;
  /** How it ended. ⚠️ Only a file that was saved may be called so (#5068). */
  save(fileName: string, text: string): Promise<SaveOutcome>;
  /** Absent where the platform cannot share. */
  share?: ((text: string) => Promise<void>) | undefined;
  /** True where a copy clears itself (the iOS shell, #3788), so the panel says so. */
  copyExpires?: boolean | undefined;
}

/**
 * The two things a sensitive copy needs from `@onyourleft/mobile`. The TYPE is
 * named, which the compiler erases; the functions arrive through `load`, an
 * `import()`, so a browser downloads no line of Capacitor.
 */
export type ShellClipboardModule = Pick<
  typeof Mobile,
  'capacitorSensitiveClipboardPlugin' | 'copySensitive'
>;

const loadShellClipboard = async (): Promise<ShellClipboardModule> => import('@onyourleft/mobile');

/**
 * The platform's own: the clipboard, a file saved as every other is
 * (`transfer/save-file.ts`), and the share sheet where there is one.
 *
 * **Copy, inside a shell, is marked sensitive** — #3788. A browser's
 * `navigator.clipboard.writeText` cannot say the codes are a secret, so a
 * clipboard history, a synced clipboard or a keyboard's suggestions keep them.
 * In the Android and iOS shells the copy goes through each shell's
 * `SensitiveClipboard` plugin instead (`apps/mobile/src/sensitive-clipboard/`):
 * Android's `EXTRA_IS_SENSITIVE`, iOS's local-only, expiring pasteboard. A
 * plugin that fails is a copy that failed — the panel says so — never a quiet
 * fall back to an unmarked copy. A native shell naming neither platform is a
 * browser here (`support/capacitor.ts` §`shellKind`).
 */
export function browserCodesOut(
  capacitor: CapacitorGlobal | undefined = platformCapacitor(),
  load: () => Promise<ShellClipboardModule> = loadShellClipboard,
  save: SaveFile = platformFileSaver(capacitor).save,
): CodesOut {
  const nav = globalThis.navigator as Partial<Navigator> | undefined;
  const kind = shellKind(capacitor);
  const inShell = kind !== undefined;
  return {
    copyExpires: kind === 'ios',
    copy: async (text) => {
      if (inShell) {
        const mobile = await load();
        await mobile.copySensitive(mobile.capacitorSensitiveClipboardPlugin(), text);
        return;
      }
      if (nav?.clipboard === undefined) throw new Error('no clipboard');
      await nav.clipboard.writeText(text);
    },
    save: async (fileName, text) =>
      trySave(save, {
        fileName,
        mediaType: 'text/plain;charset=utf-8',
        bytes: new TextEncoder().encode(text),
      }),
    share:
      typeof nav?.share === 'function'
        ? async (text) => {
            await nav.share?.({ text });
          }
        : undefined,
  };
}

/** The codes as one text: what is copied, saved and shared. */
export function codesText(codes: readonly string[], origin: string | undefined): string {
  return [RECOVERY_CODES_TEXT.fileHeading(origin), RECOVERY_CODES_LEAD, '', ...codes, ''].join(
    '\n',
  );
}

/** A code as the instance compares one: any case, with hyphens and spaces dropped. */
const plain = (code: string): string => code.toLowerCase().replace(/[\s-]/g, '');

export function RecoveryCodesPanel({
  codes,
  origin,
  onDone,
  out = browserCodesOut(),
}: {
  readonly codes: readonly string[];
  /** The server the codes are for, named in what is copied and saved; `undefined` when unknown. */
  readonly origin?: string | undefined;
  /** The rider typed one back and pressed done: the codes go from the screen. */
  readonly onDone: () => void;
  readonly out?: CodesOut;
}): JSX.Element {
  // The one id the screen's tests and the Connect flow's find the panel by.
  const headingId = 'oyl-instance-recovery';
  const typeBackId = useId();
  const [typed, setTyped] = useState('');
  const [said, setSaid] = useState<SaveSaid | undefined>(undefined);
  const [wrong, setWrong] = useState(false);
  const text = codesText(codes, origin);
  const share = out.share;

  return (
    <section className="oyl-panel" aria-labelledby={headingId}>
      <h2 id={headingId}>{RECOVERY_CODES_TEXT.heading}</h2>
      {/* What the codes are, how to keep them and what losing them costs: never tucked away. */}
      <KeptVisible>
        <p>{RECOVERY_CODES_LEAD}</p>
        <p>{KEEP_CODES_ON_PAPER_TEXT}</p>
        <p>{LOSING_THE_KEY_TEXT}</p>
      </KeptVisible>
      <ul className="oyl-instance__codes">
        {codes.map((code) => (
          <li key={code}>
            <code>{code}</code>
          </li>
        ))}
      </ul>
      <p>
        <Button
          variant="secondary"
          onClick={() => {
            out.copy(text).then(
              () => {
                setSaid({
                  tone: 'success',
                  text:
                    out.copyExpires === true
                      ? RECOVERY_CODES_TEXT.copiedExpiring
                      : RECOVERY_CODES_TEXT.copied,
                });
              },
              () => {
                setSaid({ tone: 'danger', text: RECOVERY_CODES_TEXT.notCopied });
              },
            );
          }}
        >
          {RECOVERY_CODES_TEXT.copy}
        </Button>{' '}
        <Button
          variant="secondary"
          onClick={() => {
            void out.save(RECOVERY_CODES_TEXT.fileName, text).then((how) => {
              setSaid(
                how === 'chosen' || how === 'downloads'
                  ? { tone: 'success', text: RECOVERY_CODES_TEXT.saved }
                  : how === 'unchecked'
                    ? NOT_SAVED.unchecked
                    : { tone: 'danger', text: RECOVERY_CODES_TEXT.notSaved },
              );
            });
          }}
        >
          {RECOVERY_CODES_TEXT.save}
        </Button>
        {share === undefined ? null : (
          <>
            {' '}
            <Button
              variant="secondary"
              onClick={() => {
                // A share the rider cancels is no failure: nothing is said.
                share(text).catch(() => undefined);
              }}
            >
              {RECOVERY_CODES_TEXT.share}
            </Button>
          </>
        )}
      </p>
      <SaveMessage said={said} />
      <form
        className="oyl-connect__form"
        aria-labelledby={headingId}
        onSubmit={(event) => {
          event.preventDefault();
          const back = typedCode(typed);
          if (back.ok && codes.some((code) => plain(code) === back.code)) {
            onDone();
            return;
          }
          setWrong(true);
        }}
      >
        <p className="oyl-connect__field">
          <label htmlFor={typeBackId}>{RECOVERY_CODES_TEXT.typeBackLabel}</label>
          <input
            className="oyl-input"
            id={typeBackId}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value);
              setWrong(false);
            }}
          />
        </p>
        <Button type="submit" variant="secondary">
          {RECOVERY_CODES_TEXT.done}
        </Button>
        {wrong ? (
          <StatusMessage tone="danger" live>
            {RECOVERY_CODES_TEXT.typeBackWrong}
          </StatusMessage>
        ) : null}
      </form>
    </section>
  );
}
