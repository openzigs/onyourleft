// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What a screen says of a save, and a text a rider saves by pressing its name —
 * #5068, over `save-file.ts`.
 */

import { useEffect, useState, type JSX } from 'react';

import { Button } from '../design/Button';
import { StatusMessage } from '../design/StatusMessage';

import {
  FILE_SAVED_TEXT,
  platformFileSaver,
  saidOf,
  trySave,
  type FileSaver,
  type SaveSaid,
} from './save-file';

export function SaveMessage({ said }: { readonly said: SaveSaid | undefined }): JSX.Element | null {
  return said === undefined ? null : (
    <StatusMessage
      tone={said.tone}
      {...(said.label === undefined ? {} : { label: said.label })}
      live
    >
      {said.text}
    </StatusMessage>
  );
}

/**
 * A JSON text the rider saves: a `download` link in a browser, as it always
 * was, and in an app, where such a link does nothing, a button that opens the
 * system's save screen and says how that ended.
 */
export function SaveText({
  text,
  fileName,
  label,
  saver = platformFileSaver(),
}: {
  readonly text: string;
  readonly fileName: string;
  readonly label: string;
  readonly saver?: FileSaver | undefined;
}): JSX.Element | null {
  const inApp = saver.openFile !== undefined;
  const [href, setHref] = useState<string | undefined>(undefined);
  const [said, setSaid] = useState<SaveSaid | undefined>(undefined);
  useEffect(() => {
    setSaid(undefined);
    if (inApp) return undefined;
    const made = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    setHref(made);
    return () => {
      URL.revokeObjectURL(made);
    };
  }, [text, inApp]);
  if (!inApp) {
    return href === undefined ? null : (
      <p>
        <a href={href} download={fileName}>
          {label}
        </a>
      </p>
    );
  }
  return (
    <>
      <p>
        <Button
          variant="secondary"
          onClick={() => {
            void trySave(saver.save, {
              fileName,
              bytes: new TextEncoder().encode(text),
              mediaType: 'application/json',
            }).then((how) => {
              setSaid(saidOf(how, { chosen: FILE_SAVED_TEXT, downloads: FILE_SAVED_TEXT }));
            });
          }}
        >
          {label}
        </Button>
      </p>
      <SaveMessage said={said} />
    </>
  );
}
