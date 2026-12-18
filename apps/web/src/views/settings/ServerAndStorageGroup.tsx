// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Settings → Server and storage (Storage where an instance is not offered) —
 * #3642: this device's connection to a server, and how rides are kept. Moved
 * here from `views/SettingsView.tsx` unchanged.
 */

import { useEffect, useState, type JSX } from 'react';

import type { InstancePort, InstanceState } from '../../instance/instance-port';

import { PersistenceNotice } from '../../support/PersistenceNotice';
import { useOffered } from '../../shell/offered';
import { hrefFor, routeById } from '../../shell/routes';
import type { SettingsViewProps } from '../SettingsView';

/**
 * What this device's connection is, as {@link InstancePort.current} reads it:
 * `undefined` until it answers, and kept with the port it answered for, so a
 * new port reads as unanswered until it does (`where-rides-are.ts` does the
 * same for About). The More menu's Instance line reads it too (#2859).
 */
export function useInstanceState(port: InstancePort | undefined): InstanceState | undefined {
  const [answer, setAnswer] = useState<
    { readonly port: InstancePort; readonly state: InstanceState } | undefined
  >(undefined);
  useEffect(() => {
    if (port === undefined) return undefined;
    let cancelled = false;
    port
      .current()
      .then((state) => {
        if (!cancelled) setAnswer({ port, state });
      })
      // Deliberate: a read that throws leaves the card on its unanswered wording.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [port]);
  if (port === undefined) return { kind: 'not-connected' };
  return answer?.port === port ? answer.state : undefined;
}

/**
 * The Instance section's line — #2756. It used to say *Connect to an
 * instance* on a device that was connected, and the owner read a connected
 * tablet as a disconnected one. Connected, it says so: the instance's ADDRESS
 * and the rider's name there, both as the instance answered them, never a
 * position. With nothing connected it offers to connect to a server. A device that
 * holds a sign-in the instance did not answer as connected (signed out,
 * unreachable, or a sign-in it cannot read) names the address and sends the
 * rider to the Instance screen, which says which. Wording approved by the
 * owner in #2756's pull request (2026-11-18), which says "server" where the
 * setup screens do. Signed out has its own line since #4537 (owner ruling
 * 2026-12-18): the instance answered and refused the sign-in, so it is not
 * "not answering".
 */
function InstanceLink({ port }: { readonly port: InstancePort | undefined }): JSX.Element {
  const state = useInstanceState(port);
  const href = hrefFor(routeById('instance'));
  const see = <a href={href}>See this device’s connection</a>;
  if (state === undefined) {
    return <p>{see} and your devices there, or connect to a server to ride with other people.</p>;
  }
  switch (state.kind) {
    case 'not-connected':
      return (
        <p>
          <a href={href}>Connect to a server</a>, to ride with other people, and see this device’s
          connection and your devices there.
        </p>
      );
    case 'connected':
      return (
        <p>
          Connected to your server at {state.origin} as {state.displayName}. {see} and your devices
          there.
        </p>
      );
    case 'signed-out':
      return (
        <p>
          Your server at {state.origin} no longer accepts this device’s sign-in.{' '}
          <a href={href}>See why</a>.
        </p>
      );
    case 'unreadable':
    case 'unreachable':
      return (
        <p>
          Your server at {state.origin} is not answering right now. <a href={href}>See why</a>.
        </p>
      );
  }
}

/** What the Server and storage group is handed. */
export type ServerAndStorageGroupProps = Pick<SettingsViewProps, 'instance' | 'storage'>;

/**
 * Settings → Server and storage: the Instance line where an instance is
 * offered (#1780), and whether this browser keeps the rides.
 */
export function ServerAndStorageGroup({
  instance,
  storage,
}: ServerAndStorageGroupProps): JSX.Element {
  const offered = useOffered();
  return (
    <>
      {/* #777. A link, not the form: the one screen that sends something to a
          server is its own page, with what it sends above its Connect button. */}
      {!offered.instance ? null : (
        <section className="oyl-panel" aria-labelledby="oyl-instance-link-heading">
          <h3 id="oyl-instance-link-heading">Instance</h3>
          <InstanceLink port={instance} />
        </section>
      )}

      <PersistenceNotice {...(storage === undefined ? {} : { storage })} />
    </>
  );
}
