// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { HttpCounters, labelValue, renderMetrics } from './metrics.ts';

describe('the metrics document — #791', () => {
  it('writes each worker’s riders, rooms, tick lateness and refusals, and the HTTP counts by pattern', () => {
    const http = new HttpCounters();
    http.observe('/v1/rooms/{roomId}/ticket', 200, undefined);
    http.observe('/v1/rooms/{roomId}/ticket', 401, 'unauthenticated');
    http.observe(null, 404, 'not_found');
    const text = renderMetrics(
      [
        {
          index: 0,
          connectedRiders: 3,
          rooms: 1,
          tickLatenessP50Ms: 2,
          tickLatenessP99Ms: 11,
          rssBytes: 1024,
          refusals: { 'too-slow': 1 },
        },
      ],
      http,
    );
    expect(text).toContain('oyl_room_connected_riders{worker="0"} 3');
    expect(text).toContain('oyl_room_tick_lateness_ms{worker="0",quantile="0.99"} 11');
    expect(text).toContain('oyl_room_refusals_total{worker="0",reason="too-slow"} 1');
    expect(text).toContain(
      'oyl_http_requests_total{route="/v1/rooms/{roomId}/ticket",status="401"} 1',
    );
    expect(text).toContain('oyl_http_refusals_total{route="none",reason="not_found"} 1');
  });

  it('writes the instance’s counts, each ceiling the operator set and none it did not, and the router’s refusals — #3749', () => {
    const text = renderMetrics([], new HttpCounters(), {
      ceilings: { sockets: 150, rooms: undefined, seated: 3 },
      counts: { sockets: 4, rooms: 2, seated: 3 },
      refusals: { 'instance-full': 2 },
    });
    const lines = text.split('\n');
    for (const expected of [
      'oyl_instance_room_sockets 4',
      'oyl_instance_room_sockets_ceiling 150',
      'oyl_instance_rooms_running 2',
      'oyl_instance_riders_seated 3',
      'oyl_instance_riders_seated_ceiling 3',
      'oyl_room_refusals_total{worker="router",reason="instance-full"} 2',
    ]) {
      expect(lines).toContain(expected);
    }
    expect(text).not.toContain('oyl_instance_rooms_running_ceiling');
  });

  it('writes the month’s hosted-AI spend with no label, and the ceiling reached as 1 — #3513', () => {
    const spend = { ceiling: 20, hostingBill: 5.35, spent: 14.5, estimated: 1.25, reserved: 0.1 };
    const reached = renderMetrics([], new HttpCounters(), undefined, undefined, undefined, {
      ...spend,
      ceilingReached: true,
    }).split('\n');
    for (const line of [
      'oyl_hosted_ai_spend_ceiling_dollars 20',
      'oyl_hosted_ai_hosting_bill_dollars 5.35',
      'oyl_hosted_ai_spent_dollars 14.5',
      'oyl_hosted_ai_estimated_dollars 1.25',
      'oyl_hosted_ai_reserved_dollars 0.1',
      'oyl_hosted_ai_ceiling_reached 1',
    ]) {
      expect(reached).toContain(line);
    }
    const room = renderMetrics([], new HttpCounters(), undefined, undefined, undefined, {
      ...spend,
      ceilingReached: false,
    });
    expect(room.split('\n')).toContain('oyl_hosted_ai_ceiling_reached 0');
    // #4002: the refusals for no credit, only where the key is shared.
    expect(room).not.toContain('oyl_hosted_ai_no_credit_total');
    const shared = renderMetrics([], new HttpCounters(), undefined, undefined, undefined, {
      ...spend,
      ceilingReached: false,
      noCredit: 2,
    });
    expect(shared.split('\n')).toContain('oyl_hosted_ai_no_credit_total 2');
    expect(renderMetrics([], new HttpCounters())).not.toContain('oyl_hosted_ai_');
  });

  it('refuses to write a label value that could be a name, a coordinate or anything free-form', () => {
    for (const value of ['Ann Rider', '51.501364,-0.14', 'a"b', 'x'.repeat(81), 'é']) {
      expect(() => labelValue(value), value).toThrow(RangeError);
    }
    expect(labelValue('/v1/rooms/{roomId}/ticket')).toBe('/v1/rooms/{roomId}/ticket');
  });
});
