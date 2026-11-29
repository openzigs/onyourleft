// SPDX-License-Identifier: Apache-2.0

/**
 * **Nothing a room sends about its line, and nothing a leader sends, can be a
 * cue, a sentence or a trainer command** — #3433, ADR 0104 D-2.3, D-3.7 and
 * D-6.6.
 *
 * A smart trainer applies resistance to a person who is pedalling (CLAUDE.md
 * §6), and a room is untrusted input. So the line part of the frame, the
 * line's settings in the welcome and the three line inputs are walked **in the
 * schema the decoder is driven by**, and fail on:
 *
 * - a field whose name says cue, sentence, power, target, resistance, ERG,
 *   grade, correction or gap — the decoder refuses every key the schema does
 *   not have, so a field the walk cannot see is one no message can carry;
 * - **any free-text field at all**: a `string` shape is the only one a
 *   sentence fits in. Enums are closed lists of keys, never words for a rider.
 *
 * And it checks that it would find each, so a walk that went blind is red.
 */

import { describe, expect, it } from 'vitest';

import { MESSAGE_FIELDS, type Field, type Shape } from './schema';

/** Words a field may not carry, matched against a key's camelCase words, whole. */
const FORBIDDEN_WORDS = new Set([
  'cue',
  'cues',
  'sentence',
  'sentences',
  'text',
  'message',
  'words',
  'say',
  'instruction',
  'power',
  'watts',
  'target',
  'resistance',
  'erg',
  'grade',
  'gradient',
  'slope',
  'correction',
  'gap',
]);

function words(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter((word) => word.length > 0)
    .map((word) => word.toLowerCase());
}

interface Seen {
  readonly path: string;
  readonly kind: Shape['kind'];
}

function walkFields(fields: Readonly<Record<string, Field>>, path: string): Seen[] {
  return Object.entries(fields).flatMap(([key, field]) => walkShape(field.shape, `${path}.${key}`));
}

function walkShape(shape: Shape, path: string): Seen[] {
  const here: Seen = { path, kind: shape.kind };
  switch (shape.kind) {
    case 'object':
      return [here, ...walkFields(shape.fields, path)];
    case 'array':
      return [here, ...walkShape(shape.items, `${path}[]`)];
    case 'tuple':
      return [
        here,
        ...[...shape.slots, ...(shape.tail ?? [])].flatMap((slot) =>
          walkShape(slot.shape, `${path}.${slot.name}`),
        ),
      ];
    case 'rows':
      return [here, ...walkShape(shape.row, `${path}[]`)];
    default:
      return [here];
  }
}

/** The line's part of every message: what a room says of its line, and what a client may ask of it. */
function lineParts(fields: typeof MESSAGE_FIELDS): Seen[] {
  return [
    ...walkShape(fields.frame.line.shape, 'frame.line'),
    ...walkShape(fields.welcome.roomConfig.shape.fields.groupLine.shape, 'welcome.groupLine'),
    ...walkFields(fields['line-press'], 'line-press'),
    ...walkFields(fields['line-pace'], 'line-pace'),
    ...walkFields(fields['line-order'], 'line-order'),
  ];
}

function offending(seen: readonly Seen[]): string[] {
  return seen
    .filter(
      (entry) =>
        entry.kind === 'string' ||
        words(entry.path.split('.').at(-1) ?? '').some((word) => FORBIDDEN_WORDS.has(word)),
    )
    .map((entry) => entry.path);
}

describe('the line’s messages carry no cue, sentence or trainer command — #3433, ADR 0104 D-6.6', () => {
  it('walks the line part, the line’s settings and all three inputs, nested slots included', () => {
    const paths = lineParts(MESSAGE_FIELDS).map((entry) => entry.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        'frame.line.phase',
        'frame.line.order[].role',
        'frame.line.speedCentimetresPerSecond',
        'frame.line.leader',
        'welcome.groupLine.drop',
        'line-press.press',
        'line-pace.step',
        'line-order.frontFirst[]',
      ]),
    );
  });

  it('finds no field for a cue, a sentence, a power, a resistance or an ERG target, and no free text', () => {
    expect(offending(lineParts(MESSAGE_FIELDS))).toEqual([]);
  });

  it('would find each, at any depth — the control', () => {
    const line = MESSAGE_FIELDS.frame.line.shape;
    const planted = {
      ...MESSAGE_FIELDS,
      frame: {
        ...MESSAGE_FIELDS.frame,
        line: {
          shape: {
            kind: 'object',
            fields: {
              ...line.fields,
              cueKind: { shape: { kind: 'enum', values: ['pull-off'] } },
              order: {
                shape: {
                  ...line.fields.order.shape,
                  row: {
                    kind: 'tuple',
                    slots: [
                      ...line.fields.order.shape.row.slots,
                      { name: 'gapMetres', shape: { kind: 'number', minimum: 0, maximum: 1 } },
                    ],
                  },
                },
              },
            },
          },
        },
      },
      'line-pace': {
        ...MESSAGE_FIELDS['line-pace'],
        targetWatts: { shape: { kind: 'number', minimum: 0, maximum: 2_500 } },
        ergTarget: { shape: { kind: 'number', minimum: 0, maximum: 2_500 } },
        resistanceLevel: { shape: { kind: 'integer', minimum: 0, maximum: 100 } },
      },
      'line-order': {
        ...MESSAGE_FIELDS['line-order'],
        note: { shape: { kind: 'string', pattern: /^.*$/, maximumLength: 80 } },
      },
    } as unknown as typeof MESSAGE_FIELDS;
    expect(offending(lineParts(planted)).sort()).toEqual(
      [
        'frame.line.cueKind',
        'frame.line.order[].gapMetres',
        'line-order.note',
        'line-pace.ergTarget',
        'line-pace.resistanceLevel',
        'line-pace.targetWatts',
      ].sort(),
    );
  });
});
