// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The document the Credits screen renders is the document `check:notices`
 * holds — #664.
 *
 * Read back through the loader the screen uses, and compared byte for byte
 * with the committed file the generator writes and the build serves. A loader
 * that read anything else — the contents file, a stale copy, an empty string
 * — would render a rider a notices document the gate never checked.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { POSE_DIRECTORY, POSE_RUNTIME_WASM_FILE } from '../camera/pose-files';

import {
  loadNoticesDocument,
  loadPoseNoticesDocument,
  loadRoutingNoticesDocument,
} from './notices-document';

const COMMITTED = join(import.meta.dirname, '../../public/licences/third-party.txt');

describe('loadNoticesDocument (#664)', () => {
  it('reads the committed notices document, verbatim', async () => {
    const loaded = await loadNoticesDocument();
    expect(loaded).toBe(readFileSync(COMMITTED, 'utf8'));
  });

  it('is the whole document, licence text included, not only its contents', async () => {
    const loaded = await loadNoticesDocument();
    expect(loaded).toMatch(/^THIRD-PARTY SOFTWARE IN ON YOUR LEFT/);
    // The Lucide/Feather case: the MIT half of lucide-react's own LICENSE,
    // which its manifest's `ISC` does not say.
    expect(loaded).toContain('Cole Bemis');
    expect(loaded).toContain('Permission is hereby granted, free of charge');
  });
});

describe('loadRoutingNoticesDocument (#2734)', () => {
  const ROUTING = join(import.meta.dirname, '../../public/routing/third-party.txt');
  const INPUTS = join(import.meta.dirname, '../../third-party-notices.json');

  it('reads the committed engine licence texts, verbatim', async () => {
    expect(await loadRoutingNoticesDocument()).toBe(readFileSync(ROUTING, 'utf8'));
  });

  it('carries every licence text the reviewed entry names, and the notices name the file they are in', async () => {
    const inputs = JSON.parse(readFileSync(INPUTS, 'utf8')) as {
      copiedIntoBuild: {
        vendored?: { document?: string; upstream?: { url: string; text: string }[] };
      }[];
    };
    const separate = inputs.copiedIntoBuild.filter(
      (file) => file.vendored?.document === 'routing/third-party.txt',
    );
    expect(separate).toHaveLength(1);
    const upstream = separate[0]?.vendored?.upstream ?? [];
    expect(upstream.length).toBeGreaterThan(10);
    const routing = await loadRoutingNoticesDocument();
    const notices = await loadNoticesDocument();
    for (const text of upstream) {
      // Line endings normalised, as the generator does; the words untouched.
      const words = text.text
        .replace(/\r\n?/g, '\n')
        .replace(/^\u{FEFF}/u, '')
        .trim();
      expect(routing, text.url).toContain(words);
      expect(notices, text.url).toContain(`from ${text.url}`);
    }
    expect(notices).toContain('in routing/third-party.txt');
    // And the document itself no longer carries the largest of them.
    expect(notices).not.toContain('Boost Software License - Version 1.0');
  });
});

describe('loadPoseNoticesDocument (#4777)', () => {
  const POSE = join(import.meta.dirname, '../../public/pose/third-party.txt');
  const INPUTS = join(import.meta.dirname, '../../third-party-notices.json');
  const SEPARATOR = '='.repeat(72);

  /**
   * The entries of a notices document, by the name each opens with. Split on
   * the separator as a WHOLE line, as the generator's own reader does: a
   * licence text may rule itself off with a longer line of the same character
   * (`@mediapipe/tasks-vision` 1.5.0's `LICENSE` does, with 75), and that is
   * not the end of an entry.
   */
  const entriesOf = (document: string): Map<string, string> =>
    new Map(
      `\n${document}`
        .split(`\n${SEPARATOR}\n`)
        .slice(1)
        .map((entry) => [/^Name: (.+)\n/.exec(entry)?.[1] ?? '', entry]),
    );

  /** The one package the reviewed inputs give this document to. */
  function reviewedPackage(): string {
    const inputs = JSON.parse(readFileSync(INPUTS, 'utf8')) as {
      separateDocuments?: Record<string, { document?: string }>;
    };
    const named = Object.entries(inputs.separateDocuments ?? {}).filter(
      ([, entry]) => entry.document === 'pose/third-party.txt',
    );
    expect(named).toHaveLength(1);
    return named[0]?.[0] ?? '';
  }

  it('reads the committed pose library licence texts, verbatim', async () => {
    const committed = readFileSync(POSE, 'utf8');
    expect(committed).toMatch(
      /^THIRD-PARTY NOTICES IN ON YOUR LEFT: THE LICENCE TEXTS OF ONE PACKAGE/,
    );
    expect(await loadPoseNoticesDocument()).toBe(committed);
  });

  it('carries every text the notices name for the package, and the notices carry none of them', async () => {
    const name = reviewedPackage();
    const pose = await loadPoseNoticesDocument();
    const named = entriesOf(await loadNoticesDocument()).get(name) ?? '';
    const carried = entriesOf(pose).get(name) ?? '';

    // The notices' entry is the pointer and nothing else: one section, which
    // names the file and each text in it.
    expect(named).toContain('in pose/third-party.txt');
    expect(named.match(/^--- .+ ---$/gm)).toEqual(['--- Its licence texts ---']);
    const headings = [...named.matchAll(/^ {2}(\S.*)$/gm)].map((match) => match[1] ?? '');
    expect(headings.length).toBeGreaterThan(0);

    // Each text it names is a section of the document of its own, in the
    // order the notices give, with words under it. Found by its own heading
    // line, because a licence text may hold a line shaped like one.
    let from = 0;
    const starts = headings.map((heading) => {
      const at = carried.indexOf(`\n--- ${heading} ---\n\n`, from);
      expect(at, heading).toBeGreaterThan(-1);
      from = at + 1;
      return at;
    });
    headings.forEach((heading, index) => {
      const body = carried.slice(
        (starts[index] ?? 0) + `\n--- ${heading} ---\n\n`.length,
        starts[index + 1] ?? carried.length,
      );
      expect(body.trim().length, heading).toBeGreaterThan(40);
      // A text that says the licence is at the end of this document is right about that.
      const appended =
        /^The full text of (\S+) is reproduced once, at the end of this document\.$/m.exec(
          body,
        )?.[1];
      if (appended !== undefined) {
        expect(pose, heading).toContain(`\n${SEPARATOR}\nAppendix: ${appended}\n`);
      }
    });
    // And the same version in both, so the document is the installed package's.
    expect(/^Version: (.+)$/m.exec(carried)?.[1]).toBe(/^Version: (.+)$/m.exec(named)?.[1]);
  });

  it('names the runtime it is served beside, which is where the build puts it', async () => {
    const pose = await loadPoseNoticesDocument();
    expect(pose).toContain(`\n  ${POSE_DIRECTORY}${POSE_RUNTIME_WASM_FILE}\n`);
  });
});
