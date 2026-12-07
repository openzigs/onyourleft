// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The secrets rotation table (#3733) names every secret file the VPS deploy
 * reads. The list is DERIVED, not written down: from the VPS compose files,
 * Alloy's config and the scripts beside them (every path into
 * `secrets-restic/`, `secrets-alloy/`, the mount points they are read at, and
 * `/etc/onyourleft/`, and the file lists the restic scripts loop over), and
 * from the instance's own secrets folder as `src/` names its files. A secret a
 * later change adds to any of them, and forgets to put in the table, is red
 * here; so is a row for a file nothing reads any more.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { SMTP_PASSWORD_FILE } from './mail/smtp-settings.ts';
import { SETUP_CODE_FILE } from './setup/setup-code.ts';
import { SECRET_FILES } from './setup/secrets.ts';

const VPS = fileURLToPath(new URL('../deploy/vps/', import.meta.url));
const RUNBOOKS = fileURLToPath(
  new URL('../../../docs/self-hosting/vps-runbooks.md', import.meta.url),
);

/** The files the box runs or reads: every script, compose file and Alloy config; no suite. */
function deployFiles(): { readonly name: string; readonly text: string }[] {
  const names = [
    ...readdirSync(VPS).filter(
      (name) => (name.endsWith('.sh') && !name.endsWith('.test.sh')) || name.endsWith('.yaml'),
    ),
    join('alloy', 'config.alloy'),
  ];
  return names.map((name) => ({ name, text: readFileSync(join(VPS, name), 'utf8') }));
}

/** Every secret file the deploy reads, as the table names it (`secrets-restic/repository`). */
function derivedSecretFiles(): Set<string> {
  const found = new Set<string>();
  for (const { text } of deployFiles()) {
    for (const m of text.matchAll(
      /(?:\.\/|\b)secrets-(restic|alloy)\/([a-z][a-z0-9-]*)|\/run\/secrets\/(restic|alloy)\/([a-z][a-z0-9-]*)/g,
    )) {
      found.add(`secrets-${m[1] ?? m[3] ?? ''}/${m[2] ?? m[4] ?? ''}`);
    }
    for (const m of text.matchAll(/\/run\/secrets\/onyourleft\/([a-z][a-z0-9-]*)/g)) {
      found.add(`secrets/${m[1] ?? ''}`);
    }
    for (const m of text.matchAll(/\/etc\/onyourleft\/([a-z][a-z0-9-]*)/g)) {
      found.add(`/etc/onyourleft/${m[1] ?? ''}`);
    }
    // The restic scripts name their files bare: in a loop over the
    // credentials folder, and as each timer's ping file.
    if (/secrets-restic\/\$\{file\}|\$\{SECRETS\}\/\$\{file\}/.test(text)) {
      for (const m of text.matchAll(/^\s*for file in ([a-z0-9 -]+); do$/gm)) {
        for (const each of (m[1] ?? '').split(' ').filter((word) => word !== '')) {
          found.add(`secrets-restic/${each}`);
        }
      }
    }
    if (/secrets-restic/.test(text)) {
      for (const m of text.matchAll(/\b(ping-[a-z]+)\b/g))
        found.add(`secrets-restic/${m[1] ?? ''}`);
    }
  }
  // The instance's own folder (`secrets/` beside compose.yaml), as src/ names its files.
  for (const file of [...Object.values(SECRET_FILES), SMTP_PASSWORD_FILE, SETUP_CODE_FILE]) {
    found.add(`secrets/${file}`);
  }
  return found;
}

/** The first column of the "Files on the box" table, unquoted. */
function tableRows(): Set<string> {
  const text = readFileSync(RUNBOOKS, 'utf8');
  const section = /^### 1\.1 Files on the box\n([\s\S]*?)^### /m.exec(text)?.[1] ?? '';
  return new Set(
    [...section.matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1] ?? '').filter((row) => row !== ''),
  );
}

describe('the secrets rotation table (#3733)', () => {
  it('derives the secret files from the deploy itself, those of every kind among them', () => {
    const derived = derivedSecretFiles();
    for (const known of [
      'secrets/instance-secret-key',
      'secrets/metrics-token',
      'secrets-alloy/remote-write-token',
      'secrets-alloy/metrics-token',
      'secrets-restic/repository',
      'secrets-restic/restic-password',
      'secrets-restic/b2-credentials',
      'secrets-restic/ping-backup',
      'secrets-restic/ping-drill',
      '/etc/onyourleft/ntfy-url',
      '/etc/onyourleft/healthchecks-url',
    ]) {
      expect(derived).toContain(known);
    }
  });

  it('has a row for every secret file the deploy reads, and none for a file nothing reads', () => {
    expect([...tableRows()].sort()).toEqual([...derivedSecretFiles()].sort());
  });
});
