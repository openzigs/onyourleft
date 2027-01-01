// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `GET /metrics` (#791): a small set of numbers in the Prometheus text format,
 * served only when the operator turns it on (`OYL_INSTANCE_METRICS=on`).
 *
 * | Metric | Labels |
 * |---|---|
 * | `oyl_room_connected_riders` | `worker` |
 * | `oyl_rooms` | `worker` |
 * | `oyl_room_tick_lateness_ms` | `worker`, `quantile` (0.5, 0.99) — spike 0013's first thing to fail at saturation |
 * | `oyl_room_worker_resident_bytes` | `worker` |
 * | `oyl_room_refusals_total` | `worker` (or `router`, for what the router refuses itself), `reason` (`close-codes.ts`'s reasons) |
 * | `oyl_instance_room_sockets`, `oyl_instance_rooms_running`, `oyl_instance_riders_seated` | none — #3749's counts |
 * | `oyl_instance_room_sockets_ceiling`, `oyl_instance_rooms_running_ceiling`, `oyl_instance_riders_seated_ceiling` | none — #3749's ceilings, each written only when the operator set it |
 * | `oyl_http_requests_total` | `route` (the PATTERN, `/v1/rooms/{roomId}/ticket`), `status` |
 * | `oyl_http_refusals_total` | `route`, `reason` (the error code, `errors.ts`) |
 * | `oyl_mail_sent_total`, `oyl_mail_failed_total`, `oyl_mail_budget_refused_total`, `oyl_mail_queue_dropped_total`, `oyl_mail_recovery_capped_total` | none — only with a mailer configured (#3734, #3781) |
 * | `oyl_phone_alerts_sent_total`, `oyl_phone_alerts_failed_total` | none — pushes to the owner's phone (#5124, `alerts/phone-alerts.ts`), only on an instance with a secrets folder |
 * | `oyl_sealed_classical_requests`, `oyl_sealed_probes` | `app_version`: a version that passed `isAppVersion`'s grammar, `older` or `other` — this UTC day's counts (#3913, ADR 0109 D-7, `sealed/version-counts.ts`). ⚠️ A `v: 1` request is counted before its signature is checked, so anyone can fill the day's 64 versions (#3935) |
 * | `oyl_sealed_counts_period_start_seconds` | none — when the day those counts are for began |
 * | `oyl_hosted_ai_spend_ceiling_dollars`, `oyl_hosted_ai_hosting_bill_dollars`, `oyl_hosted_ai_spent_dollars`, `oyl_hosted_ai_estimated_dollars`, `oyl_hosted_ai_reserved_dollars`, `oyl_hosted_ai_ceiling_reached` | none — this UTC month's hosted-AI ceiling, hosting bill, settled spend and open reservations (#3513, `analysis/allowance.ts`), only where the operator set a ceiling. The alert rules divide the bill, spend and reservations by the ceiling |
 * | `oyl_hosted_ai_no_credit_total` | none — calls on the project's key the service answered 402, no credit left, since the instance started (#4002, `analysis/shared-credit.ts`), only in Share mode |
 *
 * ⚠️ **No label is ever an athlete id, a display name, a room id or a
 * coordinate.** A label value is only ever one of: a route PATTERN from the
 * route table, a status number, an error code or close reason from a fixed
 * list, a worker's index, or a quantile. {@link labelValue} refuses anything
 * else outright rather than escaping it, and `instance.test.ts` scrapes the
 * endpoint after a populated fixture and greps for each. "Sync requests" are
 * `oyl_http_requests_total` over the `/v1/` routes: the sync API itself is
 * #776's, and its routes will be counted here by pattern with no edit.
 */

import type { SpendNumbers } from './analysis/allowance.ts';
import type { SealedVersionNumbers } from './sealed/version-counts.ts';

export interface WorkerNumbers {
  readonly index: number;
  readonly connectedRiders: number;
  readonly rooms: number;
  readonly tickLatenessP50Ms: number | null;
  readonly tickLatenessP99Ms: number | null;
  readonly rssBytes: number;
  readonly refusals: Readonly<Record<string, number>>;
}

/** The instance's ceilings on rooms and what they are measured against (#3749). */
export interface InstanceNumbers {
  readonly ceilings: {
    readonly sockets?: number | undefined;
    readonly rooms?: number | undefined;
    readonly seated?: number | undefined;
  };
  readonly counts: { readonly sockets: number; readonly rooms: number; readonly seated: number };
  /** What the router refused itself, by reason: `worker="router"`. */
  readonly refusals: Readonly<Record<string, number>>;
}

/** A label value this module is willing to write: a pattern, a code, a number. */
const SAFE_LABEL = /^[A-Za-z0-9_./{}-]{1,80}$/;

export function labelValue(value: string | number): string {
  const text = String(value);
  if (!SAFE_LABEL.test(text)) throw new RangeError('not a label value this endpoint writes');
  return text;
}

/** The HTTP side's counters, fed by the handler as each response goes out. */
export class HttpCounters {
  readonly #requests = new Map<string, number>();
  readonly #refusals = new Map<string, number>();

  /** `route` is the matched PATTERN, or `null` for no route (counted as `none`). */
  observe(route: string | null, status: number, code: string | undefined): void {
    const pattern = route ?? 'none';
    const key = `${pattern} ${String(status)}`;
    this.#requests.set(key, (this.#requests.get(key) ?? 0) + 1);
    if (code !== undefined) {
      const refusal = `${pattern} ${code}`;
      this.#refusals.set(refusal, (this.#refusals.get(refusal) ?? 0) + 1);
    }
  }

  requests(): ReadonlyMap<string, number> {
    return this.#requests;
  }

  refusals(): ReadonlyMap<string, number> {
    return this.#refusals;
  }
}

function line(name: string, labels: Readonly<Record<string, string | number>>, value: number) {
  const rendered = Object.entries(labels)
    .map(([key, v]) => `${key}="${labelValue(v)}"`)
    .join(',');
  return `${name}{${rendered}} ${String(value)}`;
}

/**
 * The SMTP mailer's three counters (#3734, `mail/smtp-mailer.ts`
 * §`MailCounters`), the mail queue's drops and the per-athlete cap's (#3781). Written with NO label
 * at all: there is nothing about a send that could be one without naming a
 * rider or the provider.
 */
export interface MailNumbers {
  readonly sent: number;
  readonly failed: number;
  readonly refused: number;
  readonly dropped: number;
  readonly capped: number;
}

/** The pushes to the owner's phone (#5124). No label: not even which kind was pushed. */
export interface PhoneAlertNumbers {
  readonly sent: number;
  readonly failed: number;
}

/**
 * The whole document. A label value that is not safe throws, and the endpoint answers 500.
 * `mail` is the mailer's counters, only where the operator configured one;
 * `sealed` the day's counts of classical sealed requests and probes by app
 * version (#3913), only where the instance takes sealed requests; `spend`
 * this month's hosted-AI figures (#3513), only where the operator set a ceiling;
 * `phone` the pushes to the owner's phone (#5124).
 */
export function renderMetrics(
  workers: readonly WorkerNumbers[],
  http: HttpCounters,
  instance?: InstanceNumbers,
  mail?: MailNumbers,
  sealed?: SealedVersionNumbers,
  spend?: SpendNumbers,
  phone?: PhoneAlertNumbers,
): string {
  const out: string[] = [];
  const gauge = (name: string, help: string) => {
    out.push(`# HELP ${name} ${help}`, `# TYPE ${name} gauge`);
  };
  const counter = (name: string, help: string) => {
    out.push(`# HELP ${name} ${help}`, `# TYPE ${name} counter`);
  };

  gauge('oyl_room_connected_riders', 'Riders with a connected socket, per room worker.');
  for (const w of workers)
    out.push(line('oyl_room_connected_riders', { worker: w.index }, w.connectedRiders));
  gauge('oyl_rooms', 'Rooms open, per room worker.');
  for (const w of workers) out.push(line('oyl_rooms', { worker: w.index }, w.rooms));
  gauge('oyl_room_tick_lateness_ms', 'How late a room tick ran, per room worker.');
  for (const w of workers) {
    for (const [quantile, value] of [
      ['0.5', w.tickLatenessP50Ms],
      ['0.99', w.tickLatenessP99Ms],
    ] as const) {
      if (value !== null) {
        out.push(line('oyl_room_tick_lateness_ms', { worker: w.index, quantile }, value));
      }
    }
  }
  gauge('oyl_room_worker_resident_bytes', 'Resident memory of each room worker process.');
  for (const w of workers)
    out.push(line('oyl_room_worker_resident_bytes', { worker: w.index }, w.rssBytes));
  counter('oyl_room_refusals_total', 'Room sockets refused or let go, by reason.');
  for (const w of workers) {
    for (const [reason, count] of Object.entries(w.refusals)) {
      out.push(line('oyl_room_refusals_total', { worker: w.index, reason }, count));
    }
  }
  if (instance !== undefined) {
    for (const [reason, count] of Object.entries(instance.refusals)) {
      out.push(line('oyl_room_refusals_total', { worker: 'router', reason }, count));
    }
    // #3749: each count, and its ceiling only where the operator set one.
    for (const [name, help, count, ceiling] of [
      [
        'oyl_instance_room_sockets',
        'Room sockets held, seated or not.',
        instance.counts.sockets,
        instance.ceilings.sockets,
      ],
      [
        'oyl_instance_rooms_running',
        'Rooms running on a room worker.',
        instance.counts.rooms,
        instance.ceilings.rooms,
      ],
      [
        'oyl_instance_riders_seated',
        'Riders seated across every room, connected or holding their seat.',
        instance.counts.seated,
        instance.ceilings.seated,
      ],
    ] as const) {
      gauge(name, help);
      out.push(`${name} ${String(count)}`);
      if (ceiling !== undefined) {
        gauge(`${name}_ceiling`, `The operator's ceiling on ${name}.`);
        out.push(`${name}_ceiling ${String(ceiling)}`);
      }
    }
  }
  counter('oyl_http_requests_total', 'HTTP requests, by route pattern and status.');
  for (const [key, count] of http.requests()) {
    const [route = 'none', status = '0'] = key.split(' ');
    out.push(line('oyl_http_requests_total', { route, status }, count));
  }
  counter('oyl_http_refusals_total', 'HTTP requests refused, by route pattern and error code.');
  for (const [key, count] of http.refusals()) {
    const [route = 'none', reason = 'unknown'] = key.split(' ');
    out.push(line('oyl_http_refusals_total', { route, reason }, count));
  }
  if (mail !== undefined) {
    counter('oyl_mail_sent_total', 'Mails the SMTP server accepted.');
    out.push(`oyl_mail_sent_total ${String(mail.sent)}`);
    counter('oyl_mail_failed_total', 'Mails the SMTP mailer could not send.');
    out.push(`oyl_mail_failed_total ${String(mail.failed)}`);
    counter(
      'oyl_mail_budget_refused_total',
      'Mails refused before any connection because the day’s send budget was spent.',
    );
    out.push(`oyl_mail_budget_refused_total ${String(mail.refused)}`);
    counter(
      'oyl_mail_queue_dropped_total',
      'Mails dropped before any lookup or send because the mail queue was full.',
    );
    out.push(`oyl_mail_queue_dropped_total ${String(mail.dropped)}`);
    counter(
      'oyl_mail_recovery_capped_total',
      'Recovery codes not mailed because one athlete reached the day’s cap while the recovery share was under pressure.',
    );
    out.push(`oyl_mail_recovery_capped_total ${String(mail.capped)}`);
  }
  if (phone !== undefined) {
    counter('oyl_phone_alerts_sent_total', 'Pushes to the owner’s phone the push server took.');
    out.push(`oyl_phone_alerts_sent_total ${String(phone.sent)}`);
    counter('oyl_phone_alerts_failed_total', 'Pushes to the owner’s phone that were not taken.');
    out.push(`oyl_phone_alerts_failed_total ${String(phone.failed)}`);
  }
  if (sealed !== undefined) {
    gauge(
      'oyl_sealed_classical_requests',
      'Sealed v: 1 requests this UTC day, by the app version their frame header names (older: none; other: not a version, or past the day’s 64).',
    );
    for (const [version, count] of sealed.classical) {
      out.push(line('oyl_sealed_classical_requests', { app_version: version }, count));
    }
    gauge(
      'oyl_sealed_probes',
      'Sealed probes this UTC day, by app version, counted apart from the v: 1 requests.',
    );
    for (const [version, count] of sealed.probes) {
      out.push(line('oyl_sealed_probes', { app_version: version }, count));
    }
    gauge(
      'oyl_sealed_counts_period_start_seconds',
      'When the UTC day the sealed counts are for began, Unix seconds.',
    );
    out.push(`oyl_sealed_counts_period_start_seconds ${String(sealed.periodStart)}`);
  }
  if (spend !== undefined) {
    for (const [name, help, value] of [
      [
        'oyl_hosted_ai_spend_ceiling_dollars',
        'The month’s spend ceiling, hosting plus hosted AI, in dollars.',
        spend.ceiling,
      ],
      [
        'oyl_hosted_ai_hosting_bill_dollars',
        'The month’s hosting bill as the operator set it, in dollars.',
        spend.hostingBill,
      ],
      [
        'oyl_hosted_ai_spent_dollars',
        'What jobs on the project’s key settled to this UTC month, in dollars.',
        spend.spent,
      ],
      [
        'oyl_hosted_ai_estimated_dollars',
        'How much of that is an estimate, for jobs whose cost the model service did not say, in dollars.',
        spend.estimated,
      ],
      [
        'oyl_hosted_ai_reserved_dollars',
        'The worst cases reserved by jobs on the project’s key not yet settled, in dollars.',
        spend.reserved,
      ],
      [
        'oyl_hosted_ai_ceiling_reached',
        '1 while the month has no room for another write-up on the project’s key, so the ceiling refuses jobs; else 0.',
        spend.ceilingReached ? 1 : 0,
      ],
    ] as const) {
      gauge(name, help);
      out.push(`${name} ${String(value)}`);
    }
    if (spend.noCredit !== undefined) {
      counter(
        'oyl_hosted_ai_no_credit_total',
        'Calls on the project’s key the model service refused because the key has no credit left.',
      );
      out.push(`oyl_hosted_ai_no_credit_total ${String(spend.noCredit)}`);
    }
  }
  return `${out.join('\n')}\n`;
}
