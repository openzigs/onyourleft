// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What the Audit log page can be asked for** (#5123, ADR 0130 D-2, D-7): the
 * dates, the log, who, the action, the outcome, a search and where a page goes
 * on from, each checked for its shape by itself.
 *
 * ⚠️ **The words of a search are in a form and never in an address**
 * ({@link auditPath}, and {@link auditAsked} refuses one that has them): they
 * may be an account id or what somebody wrote. An address holds a day, a fixed
 * word or an entry's place, and nothing else.
 *
 * The page and its data route ask the same function, so that the second takes
 * nobody's word for the first.
 */

import {
  AUDIT_ACTORS,
  AUDIT_LOGS,
  AUDIT_OUTCOMES,
  straight,
  type AuditLog,
  type AuditPlace,
  type AuditQuery,
} from '../store/audit.ts';
import { OPERATOR_ACTIONS } from '../store/sql-store.ts';
import { logWords } from './pages.ts';
import { MODERATION_ACTIONS, moderationText } from './rider-page.ts';
import { MAXIMUM_SEARCH_LENGTH } from './rider-routes.ts';

/** What an address may hold, in the order it has them. */
const IN_ADDRESS = ['from', 'to', 'log', 'who', 'action', 'outcome', 'before'] as const;

/** What the page is asked, as it was sent: every field a text, or `null` where it was empty or not there. */
export type AuditAsked = Readonly<Record<(typeof IN_ADDRESS)[number] | 'words', string | null>>;

/** The fields of an address or, with `form`, of the page's own form; `undefined` for any other. */
export function auditAsked(fields: URLSearchParams, form = false): AuditAsked | undefined {
  const names = [...fields.keys()];
  const known: readonly string[] = form ? [...IN_ADDRESS, 'words', 'csrf'] : IN_ADDRESS;
  if (names.some((name) => !known.includes(name)) || new Set(names).size < names.length) {
    return undefined;
  }
  const of = (name: string): string | null => {
    const value = fields.get(name);
    return value === '' ? null : value;
  };
  // Names and reasons are kept in NFC, so words are looked for in it.
  const words = of('words')?.normalize('NFC').trim();
  return {
    from: of('from'),
    to: of('to'),
    log: of('log'),
    who: of('who'),
    action: of('action'),
    outcome: of('outcome'),
    before: of('before'),
    words: words === undefined || words === '' ? null : words,
  };
}

/** The page's own address for what is asked, but for its words; it goes on from `before`. */
export function auditPath(asked: AuditAsked, before: string | null = null): string {
  const query = new URLSearchParams(
    IN_ADDRESS.flatMap((name) => {
      const value = name === 'before' ? before : asked[name];
      return value === null ? [] : [[name, value]];
    }),
  ).toString();
  const page = '/admin/audit';
  return query === '' ? page : `${page}?${query}`;
}

const DAY_SECONDS = 24 * 60 * 60;

/** When a day, `2026-11-14`, begins in UTC; `undefined` for what is no day. */
function dayOf(value: unknown): number | undefined {
  if (typeof value !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) return undefined;
  const at = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(at) && new Date(at).toISOString().startsWith(value)
    ? at / 1000
    : undefined;
}

/** An entry's place, as an address holds it. */
export const placeText = ({ at, log, id }: AuditPlace): string =>
  `${String(at)}-${log}-${String(id)}`;

function placeOf(value: unknown): AuditPlace | undefined {
  const [, at, log, id] =
    (typeof value === 'string' &&
      /^([0-9]{1,12})-(operator|moderation)-([1-9][0-9]{0,14})$/.exec(value)) ||
    [];
  return at === undefined || log === undefined || id === undefined
    ? undefined
    : { at: Number(at), log: log as AuditLog, id: Number(id) };
}

/** Which log an action's name is of. No name is in both. */
function actionOf(value: unknown): AuditQuery['action'] | undefined {
  if (typeof value !== 'string') return undefined;
  if ((OPERATOR_ACTIONS as readonly string[]).includes(value)) {
    return { log: 'operator', name: value };
  }
  return MODERATION_ACTIONS.includes(value) ? { log: 'moderation', name: value } : undefined;
}

const oneOf =
  <Word extends string>(words: readonly Word[]) =>
  (value: unknown): Word | undefined =>
    words.find((word) => word === value);

/** Whether an entry says `words` in its action or its detail, in the words the page draws or as it is kept. */
const saysWords = (words: string) => {
  const wanted = straight(words).toLowerCase();
  return (log: AuditLog, action: string, detail: string | null): boolean =>
    (log === 'operator' ? logWords(action, detail) : [moderationText(action), action]).some(
      (said) => straight(said).toLowerCase().includes(wanted),
    );
};

/** What the store is asked, or `undefined` when one of the fields is not one of this page's. */
export function auditQueryOf(asked: Readonly<Record<string, unknown>>): AuditQuery | undefined {
  /** `null` stays `null`; anything else has to be what `read` knows. */
  const field = <T>(name: keyof AuditAsked, read: (value: unknown) => T | undefined) =>
    asked[name] === null ? null : read(asked[name]);
  const since = field('from', dayOf);
  const last = field('to', dayOf);
  const log = field('log', oneOf(AUDIT_LOGS));
  const who = field('who', oneOf(AUDIT_ACTORS));
  const action = field('action', actionOf);
  const outcome = field('outcome', oneOf(AUDIT_OUTCOMES));
  const before = field('before', placeOf);
  const words = field('words', (value) =>
    typeof value === 'string' &&
    value !== '' &&
    [...value].length <= MAXIMUM_SEARCH_LENGTH &&
    !/\p{Cc}/u.test(value)
      ? value
      : undefined,
  );
  if (
    since === undefined ||
    last === undefined ||
    log === undefined ||
    who === undefined ||
    action === undefined ||
    outcome === undefined ||
    before === undefined ||
    words === undefined
  ) {
    return undefined;
  }
  return {
    since,
    until: last === null ? null : last + DAY_SECONDS,
    log,
    who,
    action,
    outcome,
    before,
    search: words === null ? null : { words, says: saysWords(words) },
  };
}
