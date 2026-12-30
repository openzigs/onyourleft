// SPDX-License-Identifier: AGPL-3.0-or-later

/** `operator phone-alerts test` (#5124): one push, and an answer that holds nothing of the topic. */

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { PHONE_ALERT_TEST } from '../alerts/phone-alerts.ts';
import { NTFY_URL_FILE, type PhonePush, type PushResult } from '../alerts/phone-push.ts';
import { CommandError, phoneAlertsTest } from './commands.ts';
import { runCommand } from './run.ts';

let directory: string | undefined;
afterEach(async () => {
  if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

async function secretsFolder(topic?: string): Promise<string> {
  directory = await mkdtemp(join(tmpdir(), 'oyl-phone-test-'));
  if (topic !== undefined) await writeFile(join(directory, NTFY_URL_FILE), topic);
  return directory;
}

/** Runs it with a push server that answers `answer`; what it said, and what was pushed where. */
async function run(secretsDirectory: string | undefined, answer: PushResult = { taken: true }) {
  const pushed: { url: string; push: PhonePush }[] = [];
  const said = await phoneAlertsTest({
    secretsDirectory,
    send: (url, push) => {
      pushed.push({ url: url.href, push });
      return Promise.resolve(answer);
    },
  }).then(
    (report) => ({ report }),
    (error: unknown) => ({ refused: error }),
  );
  return { said, pushed };
}

describe('phone-alerts test (#5124)', () => {
  it('sends the one test push to the topic, and says it was taken', async () => {
    const { said, pushed } = await run(
      await secretsFolder('https://ntfy.example.org/your-topic\n'),
    );
    expect(said).toEqual({ report: { command: 'phone-alerts test', taken: true } });
    expect(pushed).toEqual([
      { url: 'https://ntfy.example.org/your-topic', push: PHONE_ALERT_TEST },
    ]);
  });

  it('is an error when the push was not taken, naming why and never the topic', async () => {
    const { said } = await run(await secretsFolder('https://ntfy.example.org/your-topic'), {
      taken: false,
      code: 'quota',
    });
    const { refused } = said as { refused: Error };
    expect(refused).toBeInstanceOf(CommandError);
    expect(refused.message).toContain('(quota)');
    expect(refused.message).not.toMatch(/your-topic|ntfy\.example/);
  });

  it('sends nothing with no folder, no file, or a file that names no topic', async () => {
    for (const [folder, says] of [
      [undefined, /are off/],
      [await secretsFolder(), /are off/],
      [
        await secretsFolder('http://ntfy.example.org/your-topic'),
        /put the https address of a topic/,
      ],
      [await secretsFolder('https://ntfy.example.org/%zz'), /put the https address of a topic/],
      [await secretsFolder('https://%zz@ntfy.example.org/x'), /put the https address of a topic/],
    ] as const) {
      const { said, pushed } = await run(folder);
      const { refused } = said as { refused: Error };
      expect(refused).toBeInstanceOf(CommandError);
      expect(refused.message).toMatch(says);
      expect(refused.message).toContain('Nothing was sent.');
      expect(refused.message).not.toMatch(/your-topic|ntfy\.example/);
      expect(pushed).toEqual([]);
    }
  });

  it('is a command of the CLI, failing with no topic and refusing any other word', async () => {
    const env = { secretsDirectory: await secretsFolder() };
    expect(await runCommand(['phone-alerts', 'test'], env)).toBe(1);
    expect(await runCommand(['phone-alerts'], env)).toBe(1);
    expect(await runCommand(['phone-alerts', 'test', 'extra'], env)).toBe(1);
  });
});
