// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The hosted box's alerting (#3732, epic #3507): the alert rules in
 * `deploy/alerting/rules.yaml` and the Alloy configuration that feeds them,
 * `deploy/vps/alloy/config.alloy`, held to what the issue names.
 *
 * - Every rule alerts on no data and on an error, so a metric that stops
 *   arriving is an alert, never a quiet green.
 * - Every metric a rule reads is on Alloy's allowlist, so no rule waits on a
 *   series that is dropped on the box; and every name on the allowlist is one
 *   the instance or host-metrics.sh actually writes.
 * - The rule file names no contact point, receiver, notification policy or
 *   URL: those live in the owner's account (the hosted deploy rules).
 * - Alloy sends metrics only: no log, trace, profile or remote-module
 *   component, and its two tokens are files in its own secrets folder.
 *
 * `deploy/vps/compose.yaml`'s Alloy service is read by `vps-compose.test.ts`.
 */

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { NO_CREDIT_PAUSE_MS } from './analysis/shared-credit.ts';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');

const RULES_TEXT = read('../deploy/alerting/rules.yaml');
const ALLOY = read('../deploy/vps/alloy/config.alloy');
const METRICS_SOURCE = read('./metrics.ts');
const HOST_METRICS = read('../deploy/vps/host-metrics.sh');

/** Grafana's provisioning format, as much of it as this file reads. */
interface Query {
  readonly refId: string;
  readonly datasourceUid: string;
  readonly model: {
    readonly refId: string;
    readonly expr?: string;
    readonly type?: string;
    readonly expression?: string;
    readonly conditions?: readonly { readonly evaluator: { type: string; params: number[] } }[];
  };
}
interface Rule {
  readonly uid: string;
  readonly title: string;
  readonly condition: string;
  readonly data: readonly Query[];
  readonly noDataState: string;
  readonly execErrState: string;
  readonly for: string;
  readonly annotations: { readonly summary: string };
}
interface RuleFile {
  readonly apiVersion: number;
  readonly groups: readonly { readonly name: string; readonly rules: readonly Rule[] }[];
}

/**
 * The rule file is YAML written in its JSON form (its header says why): the
 * comment lines above the document, then one JSON object.
 */
function parseRules(text: string): RuleFile {
  return JSON.parse(text.slice(text.indexOf('\n{') + 1)) as RuleFile;
}

const RULES = parseRules(RULES_TEXT);
const ALL_RULES = RULES.groups.flatMap((group) => group.rules);

/** The metric names Alloy's relabel rule keeps: its `string.join([...], "|")`. */
function allowlist(config: string): string[] {
  const list = /regex\s*=\s*string\.join\(\[([\s\S]*?)\],\s*"\|"\)/.exec(config)?.[1] ?? '';
  return [...list.matchAll(/"([^"]*)"/g)].map((match) => match[1] ?? '');
}

const ALLOWED = allowlist(ALLOY);

/** PromQL's words that are neither a function call nor a metric. */
const PROMQL_KEYWORDS = new Set([
  'by',
  'without',
  'on',
  'ignoring',
  'group_left',
  'group_right',
  'and',
  'or',
  'unless',
  'bool',
  'offset',
]);

/**
 * The metric names a PromQL expression reads: every name that is not a
 * function call, a keyword, a label matcher, a range or a string.
 */
function metricsIn(expr: string): string[] {
  const bare = expr
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ');
  return [...bare.matchAll(/([A-Za-z_:][A-Za-z0-9_:]*)(\s*\()?/g)]
    .filter((match) => match[2] === undefined && !PROMQL_KEYWORDS.has(match[1] ?? ''))
    .map((match) => match[1] ?? '');
}

/** The metrics one rule reads, over all its queries. */
function ruleMetrics(rule: Rule): string[] {
  return rule.data.flatMap((query) =>
    query.datasourceUid === '__expr__' ? [] : metricsIn(query.model.expr ?? ''),
  );
}

/** Every key anywhere in a JSON value. */
function keysIn(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysIn);
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, inner]) => [key, ...keysIn(inner)]);
  }
  return [];
}

describe('deploy/alerting/rules.yaml — the rules (#3732)', () => {
  it('is one group of rules in Grafana’s provisioning format', () => {
    expect(RULES.apiVersion).toBe(1);
    expect(ALL_RULES.length).toBeGreaterThanOrEqual(10);
    expect(new Set(ALL_RULES.map((rule) => rule.uid)).size).toBe(ALL_RULES.length);
  });

  it('alerts on no data and on an error, on every rule', () => {
    for (const rule of ALL_RULES) {
      expect(rule.noDataState, rule.uid).toBe('Alerting');
      expect(rule.execErrState, rule.uid).toBe('Alerting');
    }
  });

  it('reads only metrics on Alloy’s allowlist, and every rule reads one', () => {
    expect(ALLOWED.length).toBeGreaterThan(0);
    for (const rule of ALL_RULES) {
      const metrics = ruleMetrics(rule);
      expect(metrics.length, rule.uid).toBeGreaterThan(0);
      for (const metric of metrics)
        expect(ALLOWED, `${rule.uid} reads ${metric}`).toContain(metric);
    }
  });

  it('decides on a threshold over a query, and names the data source only by its placeholder', () => {
    for (const rule of ALL_RULES) {
      const condition = rule.data.find((query) => query.refId === rule.condition);
      expect(condition?.datasourceUid, rule.uid).toBe('__expr__');
      expect(condition?.model.type, rule.uid).toBe('threshold');
      const source = rule.data.find((query) => query.refId === condition?.model.expression);
      expect(source?.model.expr, rule.uid).toBeTruthy();
      for (const query of rule.data) {
        expect(['__expr__', '${OYL_GRAFANA_PROMETHEUS_UID}'], rule.uid).toContain(
          query.datasourceUid,
        );
      }
    }
  });

  it('names no contact point, receiver, notification policy or URL', () => {
    const forbidden = /contact|receiver|notif|polic|mute|template|webhook|email|ntfy/i;
    for (const key of keysIn(RULES)) expect(key).not.toMatch(forbidden);
    expect(RULES_TEXT).not.toMatch(/:\/\/|https?\b|www\.|@/i);
  });

  /** The rule reading this metric, and its threshold. */
  function ruleFor(metric: string) {
    const rule = ALL_RULES.find((each) => ruleMetrics(each).includes(metric));
    const threshold = rule?.data.find((query) => query.refId === rule.condition)?.model
      .conditions?.[0]?.evaluator;
    return { rule, threshold };
  }

  it('has every rule the issue names', () => {
    // Instance down or not ready for 5 minutes.
    const down = ALL_RULES.find((rule) =>
      rule.data.some((query) => query.model.expr?.includes('up{job="instance"}')),
    );
    expect(down?.for).toBe('5m');
    expect(ruleFor('probe_success').rule?.for).toBe('5m');
    // Disk over 80%.
    expect(ruleFor('oyl_host_disk_used_ratio').threshold).toEqual({ type: 'gt', params: [0.8] });
    // Container restarts, image drift, a new listening socket, an
    // unattended-upgrades failure: any at all.
    for (const metric of [
      'oyl_host_container_restarts_total',
      'oyl_host_image_drift',
      'oyl_host_unexpected_listeners',
      'oyl_host_unattended_upgrades_failed',
    ]) {
      expect(ruleFor(metric).threshold, metric).toEqual({ type: 'gt', params: [0] });
    }
    // Egress over a stated threshold, in bytes an hour.
    const egress = ruleFor('oyl_host_network_transmit_bytes_total');
    expect(JSON.stringify(egress.rule?.data)).toContain('[1h]');
    expect(egress.threshold?.params[0]).toBeGreaterThan(0);
    // Mail send failures and budget refusals (#3734, #3508's ruling).
    for (const metric of ['oyl_mail_failed_total', 'oyl_mail_budget_refused_total']) {
      expect(ruleFor(metric).threshold, metric).toEqual({ type: 'gt', params: [0] });
      expect(ALLOWED).toContain(metric);
    }
    // A push the instance could not send (#5124): told by another way, since the phone was not.
    expect(ruleFor('oyl_phone_alerts_failed_total').threshold).toEqual({ type: 'gt', params: [0] });
    // The host's numbers going stale is an alert of its own.
    expect(ruleFor('oyl_host_metrics_written_seconds').rule).toBeDefined();
  });

  it('says the listener rule is about public sockets, which is all check.sh counts (#3856)', () => {
    const listener = ruleFor('oyl_host_unexpected_listeners').rule;
    expect(listener?.title).toBe('A new public listening socket');
    expect(listener?.annotations.summary).toMatch(/Public sockets only/);
  });

  it('alerts on the month’s committed spend at 50% and 80% of the ceiling, and when the ceiling refuses (#3513)', () => {
    const thresholdOf = (rule: Rule) =>
      rule.data.find((query) => query.refId === rule.condition)?.model.conditions?.[0]?.evaluator;
    // The share: the hosting bill, settled spend and open reservations, over the ceiling.
    const share = ALL_RULES.filter((rule) => {
      const read = ruleMetrics(rule);
      return [
        'oyl_hosted_ai_hosting_bill_dollars',
        'oyl_hosted_ai_spent_dollars',
        'oyl_hosted_ai_reserved_dollars',
        'oyl_hosted_ai_spend_ceiling_dollars',
      ].every((metric) => read.includes(metric));
    });
    expect(
      share
        .map((rule) => thresholdOf(rule))
        .sort((a, b) => (a?.params[0] ?? 0) - (b?.params[0] ?? 0)),
    ).toEqual([
      { type: 'gt', params: [0.5] },
      { type: 'gt', params: [0.8] },
    ]);
    for (const rule of share) {
      expect(rule.data[0]?.model.expr, rule.uid).toMatch(
        /\)\s*\/\s*max\(oyl_hosted_ai_spend_ceiling_dollars\)$/,
      );
    }
    // At 100%: the instance's own word that the ceiling refuses now.
    expect(ruleFor('oyl_hosted_ai_ceiling_reached').threshold).toEqual({ type: 'gt', params: [0] });
    // And a metric that stops arriving alerts, as every rule does: a dead instance cannot hide spend.
    for (const rule of [...share, ruleFor('oyl_hosted_ai_ceiling_reached').rule]) {
      expect(rule?.noDataState).toBe('Alerting');
    }
  });
});

describe('the alert for the shared key’s credit running out (#5168)', () => {
  const rule = ALL_RULES.find((each) =>
    ruleMetrics(each).includes('oyl_hosted_ai_no_credit_total'),
  );
  const expr = rule?.data[0]?.model.expr ?? '';
  const threshold = rule?.data.find((query) => query.refId === rule.condition)?.model
    .conditions?.[0]?.evaluator;

  it('fires on any rise of the counter, at once, and reads the rise and never the count, which would never end it', () => {
    expect(expr).toMatch(/^sum\(increase\(oyl_hosted_ai_no_credit_total\[\d+h\]\)\)$/);
    expect(threshold).toEqual({ type: 'gt', params: [0] });
    expect(rule?.for).toBe('0s');
  });

  it('is one alert while the balance stays empty: it looks back over many pauses, and over all three kinds of call as one series', () => {
    // While the balance is empty each kind of call is refused at most once a
    // pause (`shared-credit.ts`), so a window of one pause would end the alert
    // between two refusals and send it again.
    const hours = Number(/\[(\d+)h\]/.exec(expr)?.[1]);
    expect(hours * 3_600_000).toBeGreaterThanOrEqual(12 * NO_CREDIT_PAUSE_MS);
    // And not so long that it stays for a day after the credit is added.
    expect(hours).toBeLessThanOrEqual(1);
    // The counter has no label, so the sum is over one series: no kind, rider or call apart.
    expect(METRICS_SOURCE).toMatch(/`oyl_hosted_ai_no_credit_total \$\{/);
  });

  it('says what happened and what to do, and names no rider, amount, account or vendor', () => {
    const said = `${rule?.title ?? ''} ${rule?.annotations.summary ?? ''}`;
    expect(said).toMatch(/credit .*has run out/);
    expect(said).toMatch(/add credit at the model service/);
    // It goes out for no data too, when no call may have been refused.
    expect(rule?.noDataState).toBe('Alerting');
    expect(said).toMatch(/Either .* or the count of such calls no longer arrives/);
    expect(rule?.title).not.toMatch(/run out|refused/);
    expect(said).not.toMatch(/\d|\$|€|£|\{\{/);
    expect(said).not.toMatch(
      /rider|athlete|account|openai|openrouter|anthropic|deepseek|mistral|google|gemini|groq|together/i,
    );
  });

  it('is in the guide’s list of rules to import, which says when to import it', () => {
    const guide = read('../../../docs/self-hosting/vps.md');
    const section = guide.slice(guide.indexOf('### 7.2 '), guide.indexOf('### 7.3 '));
    expect(rule?.uid).toBe('oyl-ai-no-credit');
    expect(section).toContain('`oyl-ai-no-credit`');
    expect(section).toContain('import it once Share mode is on');
    expect(section).toMatch(/hears only a\s+service that answers `402`/);
  });
});

describe('deploy/vps/alloy/config.alloy — what leaves the box (#3732)', () => {
  it('sends how much of the month’s spend is an estimate, a figure to read and no rule’s (#5167)', () => {
    expect(ALLOWED).toContain('oyl_hosted_ai_estimated_dollars');
  });

  /** Every component the file declares, as `kind`. */
  const components = [...ALLOY.matchAll(/^([a-z_]+(?:\.[a-z_]+)+)\s+"[^"]*"\s*\{/gm)].map(
    (match) => match[1] ?? '',
  );

  it('runs only metric components: no log, trace, profile, remote module or Docker discovery', () => {
    expect(new Set(components)).toEqual(
      new Set([
        'prometheus.scrape',
        'prometheus.exporter.blackbox',
        'prometheus.exporter.unix',
        'prometheus.relabel',
        'prometheus.remote_write',
      ]),
    );
    const code = ALLOY.split('\n')
      .filter((line) => !line.trim().startsWith('//'))
      .join('\n');
    expect(code).not.toMatch(/\b(loki|otelcol|pyroscope|faro|import|remote\.http|discovery)\./);
    expect(code).not.toMatch(/docker\.sock/);
  });

  it('sends every series through the allowlist, and writes nowhere else', () => {
    const forwards = [...ALLOY.matchAll(/forward_to\s*=\s*\[([^\]]*)\]/g)].map((match) =>
      (match[1] ?? '').trim(),
    );
    // Each scrape and the relabel rule forward; nothing else does.
    expect(forwards.length).toBe(
      components.filter((kind) => kind === 'prometheus.scrape' || kind === 'prometheus.relabel')
        .length,
    );
    for (const target of forwards) {
      expect([
        'prometheus.relabel.allowlist.receiver',
        'prometheus.remote_write.cloud.receiver',
      ]).toContain(target);
    }
    // Only the allowlist forwards to the remote write.
    expect(forwards.filter((target) => target.startsWith('prometheus.remote_write'))).toHaveLength(
      1,
    );
    expect(ALLOY).toMatch(/action\s*=\s*"keep"/);
    expect(ALLOY).toMatch(/source_labels\s*=\s*\["__name__"\]/);
  });

  it('allows only names the instance or host-metrics.sh writes, and the scrape’s own', () => {
    for (const name of ALLOWED) {
      if (name === 'up' || name === 'probe_success') continue;
      if (name.startsWith('oyl_host_')) {
        expect(HOST_METRICS, name).toContain(name);
      } else {
        // metrics.ts writes each ceiling as `${name}_ceiling`.
        expect(METRICS_SOURCE, name).toContain(`'${name.replace(/_ceiling$/, '')}'`);
      }
    }
  });

  it('reads its two tokens from files in its own secrets folder, and the rest from the environment', () => {
    expect(ALLOY).toMatch(/credentials_file\s*=\s*"\/run\/secrets\/alloy\/metrics-token"/);
    expect(ALLOY).toMatch(/password_file\s*=\s*"\/run\/secrets\/alloy\/remote-write-token"/);
    expect(ALLOY).toMatch(/url\s*=\s*sys\.env\("OYL_ALLOY_REMOTE_WRITE_URL"\)/);
    expect(ALLOY).toMatch(/username\s*=\s*sys\.env\("OYL_ALLOY_REMOTE_WRITE_USER"\)/);
    expect(ALLOY).not.toMatch(/:\/\/(?!instance:|caddy:)/);
    expect(ALLOY).not.toMatch(/\bpassword\s*=|bearer_token\s*=|credentials\s*=/);
  });

  it('reads the host only through the text-file folder: no /proc, /sys or root of the host', () => {
    expect(ALLOY).toMatch(/set_collectors\s*=\s*\["textfile"\]/);
    expect(ALLOY).toMatch(/directory\s*=\s*"\/host-metrics"/);
    expect(ALLOY).not.toMatch(/procfs_path|sysfs_path|rootfs_path/);
  });
});
