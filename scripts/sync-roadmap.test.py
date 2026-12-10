#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for scripts/sync-roadmap.py (#1348): the pure decisions, and one sync
# against an in-memory GitHub that records what was written and is read back.
#
# Run: python3 -I scripts/sync-roadmap.test.py
# CI runs it from scripts/check-repo-rules.test.sh, inside the required check.

import datetime as dt
import importlib.util
import io
import json
import os
import sys
import time
import unittest
from contextlib import redirect_stdout

_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "sync-roadmap.py")
_SPEC = importlib.util.spec_from_file_location("sync_roadmap", _PATH)
sr = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(sr)

NOW = dt.datetime(2026, 10, 14, 4, 0, tzinfo=dt.timezone.utc)


def issue(number, labels=(), title="A thing", state="OPEN", parent=None, summary=None, closed=None,
          created="2026-09-01T12:00:00Z"):
    return {
        "id": "I_%d" % number,
        "number": number,
        "title": title,
        "state": state,
        "createdAt": created,
        "closedAt": closed,
        "labels": list(labels),
        "parent": parent,
        "summary": summary,
    }


class Tier(unittest.TestCase):
    def test_each_label(self):
        for label, tier in (
            ("priority: now", "Now"),
            ("priority: next", "Next"),
            ("priority: later", "Later"),
            ("priority: high", "Device check"),
        ):
            self.assertEqual(sr.resolve_tier(1, {1: issue(1, [label])}), tier)

    def test_none_is_unranked(self):
        self.assertEqual(sr.resolve_tier(1, {1: issue(1, ["bug"])}), "Unranked")

    def test_several_takes_the_highest(self):
        labels = ["priority: high", "priority: later", "priority: next"]
        self.assertEqual(sr.resolve_tier(1, {1: issue(1, labels)}), "Next")
        self.assertEqual(sr.resolve_tier(1, {1: issue(1, labels + ["priority: now"])}), "Now")

    def test_inherited_from_the_nearest_ancestor(self):
        issues = {
            1: issue(1, ["epic", "priority: later"]),
            2: issue(2, ["priority: next"], parent=1),
            3: issue(3, parent=2),
            4: issue(4, parent=3),
        }
        self.assertEqual(sr.resolve_tier(4, issues), "Next")
        self.assertEqual(sr.resolve_tier(2, issues), "Next")

    def test_own_label_beats_the_ancestor(self):
        issues = {1: issue(1, ["priority: now"]), 2: issue(2, ["priority: later"], parent=1)}
        self.assertEqual(sr.resolve_tier(2, issues), "Later")

    def test_unknown_parent_and_cycle_end_unranked(self):
        self.assertEqual(sr.resolve_tier(2, {2: issue(2, parent=99)}), "Unranked")
        self.assertEqual(sr.resolve_tier(1, {1: issue(1, parent=2), 2: issue(2, parent=1)}), "Unranked")


class Kind(unittest.TestCase):
    def test_kinds_and_precedence(self):
        self.assertEqual(sr.kind_of(issue(1, ["epic", "bug"], title="Spike: x")), "Epic")
        self.assertEqual(sr.kind_of(issue(1, ["bug"], title="Spike: x")), "Spike")
        self.assertEqual(sr.kind_of(issue(1, ["bug"], title="Crash")), "Bug")
        self.assertEqual(sr.kind_of(issue(1, ["infra"], title="Thing")), "Issue")


class Area(unittest.TestCase):
    def test_area_label(self):
        self.assertEqual(sr.area_of(["infra", "area: racing"]), "racing")
        self.assertIsNone(sr.area_of(["infra", "area:"]))
        self.assertEqual(sr.area_of(["area: sync", "area: racing"]), "racing")

    def test_missing_options(self):
        issues = [issue(1, ["area: racing"]), issue(2, ["area: sync"]), issue(3)]
        self.assertEqual(sr.missing_area_options(issues, ["sync"]), ["racing"])
        self.assertEqual(sr.missing_area_options(issues, ["sync", "racing"]), [])


class WaitingFor(unittest.TestCase):
    """#4166: the Waiting on you view is grouped by Waiting for, set from the `awaiting:` labels."""

    def test_each_row_of_the_table(self):
        self.assertEqual(sr.waiting_for(["area: racing", "awaiting: device check"]), "Check it works")
        self.assertEqual(sr.waiting_for(["awaiting: owner"]), "Your decision or action")
        # both: the device check wins
        self.assertEqual(sr.waiting_for(["awaiting: owner", "awaiting: device check"]), "Check it works")
        self.assertIsNone(sr.waiting_for(["priority: now", "awaiting: something else"]))
        self.assertIsNone(sr.waiting_for([]))

    def test_a_desired_field_on_every_issue_none_clears(self):
        lone = issue(9, ["awaiting: owner"])
        self.assertEqual(sr.desired_fields(lone, {9: lone}, NOW)["Waiting for"], "Your decision or action")
        bare = issue(9, [])
        desired = sr.desired_fields(bare, {9: bare}, NOW)
        self.assertIn("Waiting for", desired)
        self.assertEqual(sr.field_changes(desired, {"Waiting for": "Check it works"})[-1], ("Waiting for", None))


class Progress(unittest.TestCase):
    def test_with_sub_issues(self):
        summary = {"total": 23, "completed": 10, "percentCompleted": 43}
        self.assertEqual(sr.progress_of(summary), (43, "10 of 23"))

    def test_without_sub_issues_clears(self):
        self.assertEqual(sr.progress_of({"total": 0, "completed": 0, "percentCompleted": 0}), (None, None))
        self.assertEqual(sr.progress_of(None), (None, None))


def sub(state="OPEN", created="2026-09-01T12:00:00Z", closed=None, number=None):
    return {"number": number, "createdAt": created, "closedAt": closed, "state": state}


def epic(state="OPEN", created="2026-09-01T12:00:00Z", closed=None, subs=()):
    e = issue(1, ["epic"], state=state, created=created, closed=closed)
    e["subs"] = list(subs)
    return e


# NOW is 2026-10-14; 28 days before is 2026-09-16, 90 days before is 2026-07-16.
RECENT = "2026-10-01T00:00:00Z"  # inside 28 days
OLDER = "2026-08-01T00:00:00Z"  # inside 90, outside 28
ANCIENT = "2026-06-01T00:00:00Z"  # outside 90


class Start(unittest.TestCase):
    def test_earliest_sub_issue(self):
        e = epic(created="2026-09-10T00:00:00Z", subs=[sub(created="2026-09-20T00:00:00Z"),
                                                       sub(created="2026-08-05T23:59:00Z")])
        self.assertEqual(sr.start_of(e), "2026-08-05")

    def test_epic_earlier_or_no_sub_issues(self):
        e = epic(created="2026-07-01T00:00:00Z", subs=[sub(created="2026-09-20T00:00:00Z")])
        self.assertEqual(sr.start_of(e), "2026-07-01")
        self.assertEqual(sr.start_of(epic(created="2026-07-02T00:00:00Z")), "2026-07-02")


class Target(unittest.TestCase):
    def test_closed_epic_is_its_close(self):
        e = epic(state="CLOSED", closed="2026-09-30T18:00:00Z", subs=[sub()])
        self.assertEqual(sr.target_of(e, NOW), "2026-09-30")

    def test_no_open_sub_issues_is_today(self):
        self.assertEqual(sr.target_of(epic(), NOW), "2026-10-18")
        self.assertEqual(sr.target_of(epic(subs=[sub("CLOSED", closed=ANCIENT)]), NOW), "2026-10-18")

    def test_pace_from_the_last_28_days(self):
        # 2 closed in 28 days: 0.5 a week. 3 open: ceil(6) = 6 weeks.
        subs = [sub("CLOSED", closed=RECENT)] * 2 + [sub("CLOSED", closed=OLDER)] * 5 + [sub()] * 3
        self.assertEqual(sr.target_of(epic(subs=subs), NOW), "2026-11-29")
        # 3 closed in 28 days: 0.75 a week. 4 open: ceil(5.33) = 6 weeks.
        subs = [sub("CLOSED", closed=RECENT)] * 3 + [sub()] * 4
        self.assertEqual(sr.target_of(epic(subs=subs), NOW), "2026-11-29")
        # 8 closed: 2 a week. 4 open: exactly 2 weeks, no rounding up.
        subs = [sub("CLOSED", closed=RECENT)] * 8 + [sub()] * 4
        self.assertEqual(sr.target_of(epic(subs=subs), NOW), "2026-11-01")
        # A reopened sub-issue is open work, not a close, whatever its closedAt says.
        subs = [sub("CLOSED", closed=RECENT)] * 2 + [sub(closed=RECENT)] * 2 + [sub()]
        self.assertEqual(sr.target_of(epic(subs=subs), NOW), "2026-11-29")

    def test_fallback_to_the_last_90_days(self):
        # 9 closed in 90 days, none in 28: 0.7 a week. 2 open: ceil(2.857) = 3 weeks.
        subs = [sub("CLOSED", closed=OLDER)] * 9 + [sub("CLOSED", closed=ANCIENT)] * 20 + [sub()] * 2
        self.assertEqual(sr.target_of(epic(subs=subs), NOW), "2026-11-08")

    def test_no_progress_in_90_days_clears(self):
        subs = [sub("CLOSED", closed=ANCIENT)] * 5 + [sub()]
        self.assertIsNone(sr.target_of(epic(subs=subs), NOW))

    def test_capped_at_two_years(self):
        subs = [sub("CLOSED", closed=OLDER)] + [sub()] * 200
        self.assertEqual(sr.target_of(epic(subs=subs), NOW), "2028-10-15")

    def test_no_recent_progress_section(self):
        stalled = epic(subs=[sub("CLOSED", closed=ANCIENT), sub()])
        stalled["title"] = "Stalled epic"
        moving = issue(2, ["epic"], title="Moving epic")
        moving["subs"] = [sub("CLOSED", closed=RECENT), sub()]
        issues = [stalled, moving, issue(3, ["epic"], state="CLOSED", closed=RECENT)]
        self.assertEqual([i["number"] for i in sr.no_recent_progress(issues, NOW)], [1])
        body = sr.status_update_body(issues, NOW)
        self.assertIn("No recent progress: no sub-issue closed in 90 days, so no Target (1)", body)
        self.assertIn("#1 Stalled epic", body)
        self.assertNotIn("No recent progress", sr.status_update_body([moving], NOW))

    def test_dates_only_on_epics(self):
        lookup = {1: issue(1, ["bug"])}
        self.assertNotIn("Start", sr.desired_fields(lookup[1], lookup, NOW))
        self.assertEqual(sr.field_changes(sr.desired_fields(lookup[1], lookup, NOW),
                                          {"Tier": "Unranked", "Kind": "Bug", "Start": "2026-01-01"}), [])
        e = epic(subs=[sub()])
        desired = sr.desired_fields(e, {1: e}, NOW)
        self.assertEqual((desired["Start"], desired["Target"]), ("2026-09-01", None))


class WeekEnd(unittest.TestCase):
    """#4162: a projected date moves once a week, not every night."""

    def test_rounds_up_to_the_sunday(self):
        sunday = dt.date(2026, 10, 18)
        for day in range(12, 19):  # Monday 12th to Sunday 18th
            self.assertEqual(sr.week_end(dt.date(2026, 10, day)), sunday)
        self.assertEqual(sr.week_end(dt.date(2026, 10, 19)), dt.date(2026, 10, 25))

    def test_an_unchanged_forecast_is_the_same_all_week(self):
        subs = [sub("CLOSED", closed=RECENT, number=90)] * 2 + [sub(number=3), sub(number=4)]
        e = epic(subs=subs)
        lookup = {1: e, 3: issue(3, [], parent=1), 4: issue(4, [], parent=1)}
        capped = epic(subs=[sub("CLOSED", closed=OLDER, number=90)] + [sub(number=n) for n in range(1, 201)])
        days = [NOW + dt.timedelta(days=d) for d in range(5)]  # Wednesday to Sunday
        self.assertEqual({sr.target_of(e, d) for d in days}, {"2026-11-15"})
        self.assertEqual({sr.target_of(epic(), d) for d in days}, {"2026-10-18"})
        self.assertEqual({sr.target_of(capped, d) for d in days}, {"2028-10-15"})
        self.assertEqual(len({str(sr.sub_dates(e, lookup, d)) for d in days}), 1)
        monday = NOW + dt.timedelta(days=5)
        self.assertEqual(sr.target_of(e, monday), "2026-11-22")


class SubDates(unittest.TestCase):
    def lookup(self, *issues):
        return {i["number"]: i for i in issues}

    def test_closed_sub_issue_is_created_to_closed(self):
        e = epic(subs=[sub("CLOSED", created="2026-09-02T23:00:00Z", closed="2026-10-01T05:00:00Z", number=2)])
        self.assertEqual(sr.sub_dates(e, {}, NOW), {2: {"Start": "2026-09-02", "Target": "2026-10-01"}})

    def test_open_sub_issues_in_tier_then_number_order(self):
        # 2 closes in 28 days: pace 0.5 a week, so the k-th is 2k weeks out.
        subs = [sub("CLOSED", closed=RECENT, number=90)] * 2 + [
            sub(number=13), sub(number=12), sub(number=11), sub(number=10)]
        e = epic(subs=subs)
        lookup = self.lookup(e, issue(10, [], parent=1), issue(11, ["priority: later"], parent=1),
                             issue(12, ["priority: now"], parent=1), issue(13, [], parent=1))
        lookup[1]["labels"].append("priority: next")  # 10 and 13 inherit Next
        got = sr.sub_dates(e, lookup, NOW)
        # own Now (12), own Later (11), then inherited Next by number (10, 13)
        order = sorted((n for n in got if n != 90), key=lambda n: got[n]["Target"])
        self.assertEqual(order, [12, 11, 10, 13])
        self.assertEqual([got[n]["Target"] for n in order],
                         ["2026-11-01", "2026-11-15", "2026-11-29", "2026-12-13"])

    def test_own_tier_beats_a_better_inherited_one(self):
        subs = [sub("CLOSED", closed=RECENT, number=90)] + [sub(number=5), sub(number=6)]
        e = epic(subs=subs)
        e["labels"].append("priority: now")
        lookup = self.lookup(e, issue(5, [], parent=1), issue(6, ["priority: later"], parent=1))
        got = sr.sub_dates(e, lookup, NOW)
        self.assertLess(got[6]["Target"], got[5]["Target"])

    def test_start_is_a_week_before_target_or_created_if_later(self):
        subs = [sub("CLOSED", closed=RECENT, number=90)] * 2 + [
            sub(number=3, created="2026-09-01T00:00:00Z"), sub(number=4, created="2026-10-20T00:00:00Z")]
        e = epic(subs=subs)
        got = sr.sub_dates(e, self.lookup(e, issue(3, [], parent=1), issue(4, [], parent=1)), NOW)
        self.assertEqual(got[3], {"Start": "2026-10-25", "Target": "2026-11-01"})
        self.assertEqual(got[4], {"Start": "2026-11-08", "Target": "2026-11-15"})
        subs[2]["createdAt"] = "2026-10-26T00:00:00Z"
        got = sr.sub_dates(e, self.lookup(e, issue(3, [], parent=1), issue(4, [], parent=1)), NOW)
        self.assertEqual(got[3]["Start"], "2026-10-26")

    def test_epic_target_is_the_last_sub_issues(self):
        for closed_recent, opens in ((2, 3), (1, 7), (3, 1)):
            subs = [sub("CLOSED", closed=RECENT, number=90 + n) for n in range(closed_recent)]
            subs += [sub(number=n) for n in range(1, opens + 1)]
            e = epic(subs=subs)
            lookup = self.lookup(e, *[issue(n, [], parent=1) for n in range(1, opens + 1)])
            got = sr.sub_dates(e, lookup, NOW)
            self.assertEqual(max(got[n]["Target"] for n in range(1, opens + 1)), sr.target_of(e, NOW))
        # and with the cap
        e = epic(subs=[sub("CLOSED", closed=OLDER, number=90)] + [sub(number=n) for n in range(1, 201)])
        got = sr.sub_dates(e, self.lookup(e, *[issue(n, [], parent=1) for n in range(1, 201)]), NOW)
        self.assertEqual(got[200]["Target"], sr.target_of(e, NOW))
        self.assertEqual(got[200]["Target"], "2028-10-15")

    def test_no_pace_clears_sub_issue_targets(self):
        e = epic(subs=[sub("CLOSED", closed=ANCIENT, number=90), sub(number=3, created="2026-09-05T00:00:00Z")])
        got = sr.sub_dates(e, self.lookup(e, issue(3, [], parent=1)), NOW)
        self.assertEqual(got[3], {"Start": "2026-09-05", "Target": None})

    def test_desired_fields_dates_only_epics_and_their_sub_issues(self):
        dates = {3: {"Start": "2026-10-21", "Target": "2026-10-28"}}
        lone = issue(9, [])
        self.assertNotIn("Target", sr.desired_fields(lone, {9: lone}, NOW, dates))
        child = issue(3, [], parent=1)
        self.assertEqual(sr.desired_fields(child, {3: child}, NOW, dates)["Target"], "2026-10-28")

    def test_fallback_pace_is_exactly_90_over_7(self):
        # 1 closed in 90 days, 2 open: 2 * 90/7 = 25.7 -> 26 weeks, not 24.
        e = epic(subs=[sub("CLOSED", closed=OLDER)] + [sub()] * 2)
        self.assertEqual(sr.target_of(e, NOW), "2027-04-18")

    def test_window_boundary_is_inclusive(self):
        edge = "2026-09-16T04:00:00Z"  # exactly 28 days before NOW
        self.assertEqual(sr._closed_since([sub("CLOSED", closed=edge)], NOW, 28), 1)


class Changes(unittest.TestCase):
    def test_only_what_differs(self):
        desired = {"Tier": "Now", "Kind": "Epic", "Area": "racing", "Progress %": 43, "Sub-issues done": "10 of 23"}
        current = {"Tier": "Now", "Kind": "Issue", "Area": "racing", "Progress %": 43.0, "Sub-issues done": "9 of 23"}
        self.assertEqual(sr.field_changes(desired, current), [("Kind", "Epic"), ("Sub-issues done", "10 of 23")])

    def test_clear_and_unchanged_clear(self):
        desired = {"Tier": "Unranked", "Kind": "Issue", "Area": None, "Progress %": None, "Sub-issues done": None}
        self.assertEqual(
            sr.field_changes(desired, {"Tier": "Unranked", "Kind": "Issue", "Progress %": 50.0}),
            [("Progress %", None)],
        )

    def test_status_is_never_a_change(self):
        desired = {"Tier": "Now", "Kind": "Issue", "Area": None, "Progress %": None, "Sub-issues done": None}
        changes = sr.field_changes(desired, {"Tier": "Now", "Kind": "Issue", "Status": "Done"})
        self.assertEqual(changes, [])
        self.assertNotIn("Status", sr.MANAGED_FIELDS)


class Window(unittest.TestCase):
    def test_add_and_window(self):
        old = "2026-08-01T00:00:00Z"
        recent = "2026-10-10T00:00:00Z"
        self.assertTrue(sr.should_add(issue(1)))
        self.assertTrue(sr.should_add(issue(1, ["epic"], state="CLOSED", closed=old)))
        self.assertFalse(sr.should_add(issue(1, state="CLOSED", closed=recent)))
        self.assertTrue(sr.in_read_window(issue(1, state="CLOSED", closed=recent), NOW))
        self.assertFalse(sr.in_read_window(issue(1, state="CLOSED", closed=old), NOW))
        self.assertTrue(sr.in_read_window(issue(1, ["epic"], state="CLOSED", closed=old), NOW))


class StatusUpdate(unittest.TestCase):
    def test_due(self):
        self.assertTrue(sr.status_update_due(None, NOW))
        self.assertFalse(sr.status_update_due("2026-10-09T00:00:00Z", NOW))
        self.assertTrue(sr.status_update_due("2026-10-08T03:00:00Z", NOW))

    def test_status_carries_forward(self):
        self.assertEqual(sr.status_update_status(None), "ON_TRACK")
        self.assertEqual(sr.status_update_status("AT_RISK"), "AT_RISK")

    def test_body(self):
        issues = [
            issue(5, title="Closed this week", state="CLOSED", closed="2026-10-12T00:00:00Z"),
            issue(6, title="Closed last month", state="CLOSED", closed="2026-09-01T00:00:00Z"),
            issue(7, ["priority: now", "area: racing"], title="Doing now"),
            issue(8, ["priority: next", "area: racing"], title="Doing next"),
        ]
        body = sr.status_update_body(issues, NOW)
        self.assertIn("#5 Closed this week", body)
        self.assertNotIn("#6", body)
        self.assertIn("#7 Doing now", body)
        self.assertNotIn("#8", body)

    def test_label_gaps(self):
        issues = [
            issue(1, ["epic", "priority: next", "area: racing"]),
            issue(2, ["area: racing"], parent=1),
            issue(3, ["priority: later"]),
            issue(4, ["area: sync"]),
            issue(5, [], state="CLOSED", closed="2026-10-12T00:00:00Z"),
        ]
        no_area, unranked = sr.label_gaps(issues)
        self.assertEqual([i["number"] for i in no_area], [3])
        self.assertEqual([i["number"] for i in unranked], [4])
        body = sr.status_update_body(issues, NOW)
        self.assertIn("Needs an `area:` label (1)", body)
        self.assertIn("Unranked: no `priority:` label, own or its epic's (1)", body)
        self.assertIn("labels: 1 open without an area, 1 unranked", sr.gaps_line(issues))

    def test_no_gaps_no_section(self):
        issues = [issue(1, ["priority: now", "area: racing"])]
        self.assertEqual(sr.label_gaps(issues), ([], []))
        self.assertNotIn("Needs", sr.status_update_body(issues, NOW))
        self.assertNotIn("Unranked", sr.status_update_body(issues, NOW))

    def test_body_caps_the_list(self):
        issues = [issue(n, ["priority: now"]) for n in range(sr.STATUS_LIST_CAP + 3)]
        self.assertIn("and 3 more", sr.status_update_body(issues, NOW))


FIELD_NAMES = {"F_tier": "Tier", "F_kind": "Kind", "F_pct": "Progress %", "F_done": "Sub-issues done",
               "F_area": "Area", "F_status": "Status", "F_start": "Start", "F_target": "Target",
               "F_waiting": "Waiting for"}


class FakeClient(sr.Client):
    """An in-memory board behind the real Client's query, mutate and retries."""

    def __init__(self, issues, items=None, dry_run=False, area_options=None, updates=None, date_fields=(),
                 waiting_field=True):
        super().__init__("not-a-token", dry_run)
        self.issues = issues
        self.waiting_field = waiting_field  # made by hand on the real board, never by the script
        self.date_fields = dict(date_fields)  # name -> dataType
        self.board = items or {}  # number -> {"id", "archived", "values"}
        self.area_options = area_options
        self.updates = updates or []
        self.posted = []
        self.writes = []

    def _send(self, query, variables):
        if query is sr.PROJECT_QUERY:
            fields = [
                {"id": "F_tier", "name": "Tier", "dataType": "SINGLE_SELECT",
                 "options": [{"id": "o_" + n, "name": n} for n in ("Now", "Next", "Later", "Device check", "Unranked")]},
                {"id": "F_kind", "name": "Kind", "dataType": "SINGLE_SELECT",
                 "options": [{"id": "o_" + n, "name": n} for n in ("Epic", "Issue", "Spike", "Bug")]},
                {"id": "F_pct", "name": "Progress %", "dataType": "NUMBER"},
                {"id": "F_done", "name": "Sub-issues done", "dataType": "TEXT"},
                {"id": "F_status", "name": "Status", "dataType": "SINGLE_SELECT", "options": []},
            ]
            if self.waiting_field:
                fields.append({"id": "F_waiting", "name": "Waiting for", "dataType": "SINGLE_SELECT",
                               "options": [{"id": "o_" + n, "name": n}
                                           for n in ("Check it works", "Your decision or action")]})
            for name, data_type in self.date_fields.items():
                fields.append({"id": "F_" + name.lower(), "name": name, "dataType": data_type})
            if self.area_options is not None:
                fields.append({"id": "F_area", "name": "Area", "dataType": "SINGLE_SELECT",
                               "options": [{"id": "o_" + n, "name": n} for n in self.area_options]})
            return {"organization": {"projectV2": {"id": "P", "fields": {"nodes": fields},
                                                   "statusUpdates": {"nodes": self.updates}}}}
        if query is sr.ISSUES_QUERY:
            f = variables["filter"]
            nodes = [
                i for i in self.issues.values()
                if i["state"] in f["states"] and all(label in i["labels"] for label in f.get("labels", []))
            ]
            return {"repository": {"issues": {"pageInfo": {"hasNextPage": False, "endCursor": None},
                                              "nodes": [self._node(i) for i in nodes]}}}
        if query is sr.SUB_ISSUES_QUERY:
            subs = [{"number": i["number"], "createdAt": i["createdAt"], "closedAt": i["closedAt"], "state": i["state"]}
                    for i in self.issues.values() if i["parent"] == variables["number"]]
            # Two to a page, so the paging is exercised.
            start = int(variables["after"] or 0)
            more = start + 2 < len(subs)
            return {"repository": {"issue": {"subIssues": {
                "pageInfo": {"hasNextPage": more, "endCursor": str(start + 2) if more else None},
                "nodes": subs[start:start + 2]}}}}
        if query is sr.ONE_ISSUE_QUERY:
            return {"repository": {"issue": None}}
        if query is sr.ITEMS_QUERY:
            names = FIELD_NAMES
            nodes = []
            for number, item in self.board.items():
                values = []
                for field, value in item["values"].items():
                    key = {"Progress %": "number", "Sub-issues done": "text", "Start": "date",
                           "Target": "date"}.get(field, "name")
                    values.append({key: value, "field": {"name": field}})
                assert set(names.values()) >= set(item["values"])
                nodes.append({"id": item["id"], "isArchived": item.get("archived", False),
                              "content": {"number": number, "repository": {"nameWithOwner": "openzigs/onyourleft"}},
                              "fieldValues": {"nodes": values}})
            return {"organization": {"projectV2": {"items": {
                "pageInfo": {"hasNextPage": False, "endCursor": None}, "nodes": nodes}}}}
        self.writes.append((query, variables))
        if query is sr.ADD_ITEM:
            number = int(variables["content"].split("_")[1])
            item = self.board.setdefault(number, {"id": "PVTI_%d" % number, "values": {}})
            return {"addProjectV2ItemById": {"item": {"id": item["id"]}}}
        if query in (sr.SET_VALUE, sr.CLEAR_VALUE):
            item = next(i for i in self.board.values() if i["id"] == variables["item"])
            field = FIELD_NAMES[variables["field"]]
            if query is sr.CLEAR_VALUE:
                item["values"].pop(field, None)
            else:
                value = variables["value"]
                if "singleSelectOptionId" in value:
                    item["values"][field] = value["singleSelectOptionId"][2:]
                else:
                    item["values"][field] = value.get("number", value.get("text", value.get("date")))
            return {}
        if query is sr.CREATE_FIELD:
            self.area_options = [o["name"] for o in variables["options"]]
            return {"createProjectV2Field": {"projectV2Field": {
                "id": "F_area", "name": "Area", "options": [{"id": "o_" + n, "name": n} for n in self.area_options]}}}
        if query is sr.CREATE_DATE_FIELD:
            self.date_fields[variables["name"]] = "DATE"
            return {"createProjectV2Field": {"projectV2Field": {
                "id": "F_" + variables["name"].lower(), "name": variables["name"]}}}
        if query is sr.UPDATE_FIELD:
            self.area_options = [o["name"] for o in variables["options"]]
            self.update_field_inputs = variables["options"]
            return {"updateProjectV2Field": {"projectV2Field": {
                "id": "F_area", "name": "Area", "options": [{"id": "o_" + n, "name": n} for n in self.area_options]}}}
        if query is sr.STATUS_UPDATE:
            self.posted.append(variables)
            return {}
        raise AssertionError("unexpected query")

    @staticmethod
    def _node(i):
        return {"id": i["id"], "number": i["number"], "title": i["title"], "state": i["state"],
                "createdAt": i["createdAt"], "closedAt": i["closedAt"], "labels": {"nodes": [{"name": n} for n in i["labels"]]},
                "parent": {"number": i["parent"]} if i["parent"] else None, "subIssuesSummary": i["summary"]}


def run(client, status_update=False, now=NOW):
    sr.MUTATION_INTERVAL_S = 0
    client.mutations = 0  # each night is a fresh process with a fresh budget
    client._recent.clear()
    out = io.StringIO()
    with redirect_stdout(out):
        sr.sync(client, "openzigs", 1, status_update, now)
    return out.getvalue()


def written_fields(client):
    """(issue number, field name or "add") for each write, in the order made."""
    names = []
    for query, variables in client.writes:
        if query is sr.ADD_ITEM:
            names.append((int(variables["content"].split("_")[1]), "add"))
        elif query in (sr.SET_VALUE, sr.CLEAR_VALUE):
            names.append((int(variables["item"].split("_")[1]), FIELD_NAMES[variables["field"]]))
    return names


def corpus():
    return {
        16: issue(16, ["epic", "priority: now", "area: racing"], summary={"total": 23, "completed": 10, "percentCompleted": 43}),
        785: issue(785, ["area: racing"], parent=16, created="2026-09-20T00:00:00Z"),
        786: issue(786, ["area: racing"], parent=16, state="CLOSED", closed="2026-10-01T00:00:00Z",
                   created="2026-08-30T08:00:00Z"),
        787: issue(787, ["area: racing"], parent=16, state="CLOSED", closed="2026-10-02T00:00:00Z"),
        900: issue(900, ["bug"], state="CLOSED", closed="2026-10-12T00:00:00Z"),
        901: issue(901, ["epic"], state="CLOSED", closed="2026-01-01T00:00:00Z", created="2025-11-01T00:00:00Z"),
    }


class Sync(unittest.TestCase):
    def test_first_run_fills_the_board_and_the_second_changes_nothing(self):
        client = FakeClient(corpus())
        out = run(client)
        # Read back through the board's own read path, not the write log.
        items = sr.read_items(client, "openzigs", 1)
        self.assertEqual(sorted(items), [16, 785, 901])  # a closed non-epic is not added
        # #16's sub-issues: #786 is the earliest created; 2 closed in 28 days and
        # 1 open is 0.5 a week, so 2 weeks from 2026-10-14.
        self.assertEqual(items[16]["values"], {"Tier": "Now", "Kind": "Epic", "Area": "racing",
                                               "Progress %": 43.0, "Sub-issues done": "10 of 23",
                                               "Start": "2026-08-30", "Target": "2026-11-01"})
        # #785 is open and the epic's only open sub-issue: 2 weeks out, Start a week before.
        self.assertEqual(items[785]["values"], {"Tier": "Now", "Kind": "Issue", "Area": "racing",
                                                "Start": "2026-10-25", "Target": "2026-11-01"})
        self.assertEqual(items[16]["values"]["Target"], items[785]["values"]["Target"])
        self.assertEqual(items[901]["values"], {"Tier": "Unranked", "Kind": "Epic",
                                                "Start": "2025-11-01", "Target": "2026-01-01"})
        self.assertEqual(client.area_options, ["racing"])
        self.assertEqual(client.date_fields, {"Start": "DATE", "Target": "DATE"})
        self.assertIn("summary: added 3, changed 3, unchanged 0, skipped 0", out)

        client.writes.clear()
        out = run(client)
        self.assertEqual(client.writes, [])
        self.assertIn("summary: added 0, changed 0, unchanged 3, skipped 0", out)

    def test_existing_date_fields_are_reused_and_a_wrong_type_is_not_written(self):
        client = FakeClient(corpus(), area_options=["racing"], date_fields={"Start": "DATE", "Target": "TEXT"})
        out = run(client)
        self.assertFalse(any(q is sr.CREATE_DATE_FIELD for q, _ in client.writes))
        self.assertIn("skip Target: the board's field of that name is TEXT, not DATE", out)
        self.assertEqual(client.board[16]["values"]["Start"], "2026-08-30")
        self.assertNotIn("Target", client.board[16]["values"])

    def test_a_stalled_epic_has_its_target_cleared(self):
        issues = corpus()
        issues[786]["closedAt"] = issues[787]["closedAt"] = "2026-06-01T00:00:00Z"
        board = {16: {"id": "PVTI_16", "values": {"Target": "2026-12-01"}}}
        client = FakeClient(issues, items=board, area_options=["racing"], date_fields={"Start": "DATE", "Target": "DATE"})
        run(client)
        self.assertNotIn("Target", client.board[16]["values"])
        self.assertEqual(client.board[16]["values"]["Start"], "2026-08-30")

    def test_sub_issue_targets_are_cleared_with_no_pace(self):
        issues = corpus()
        issues[786]["closedAt"] = issues[787]["closedAt"] = "2026-06-01T00:00:00Z"
        board = {785: {"id": "PVTI_785", "values": {"Target": "2026-12-01", "Start": "2026-11-24"}}}
        client = FakeClient(issues, items=board, area_options=["racing"], date_fields={"Start": "DATE", "Target": "DATE"})
        run(client)
        self.assertNotIn("Target", client.board[785]["values"])
        self.assertEqual(client.board[785]["values"]["Start"], "2026-09-20")

    def test_an_issue_with_no_epic_is_left_undated(self):
        client = FakeClient(corpus(), items={900: {"id": "PVTI_900", "values": {"Target": "2026-12-01"}}},
                            area_options=["racing"], date_fields={"Start": "DATE", "Target": "DATE"})
        run(client)
        self.assertEqual(client.board[900]["values"]["Target"], "2026-12-01")

    def test_no_date_field_is_created_once_the_budget_is_spent(self):
        client = FakeClient(corpus(), area_options=["racing"])
        client.mutations = sr.MAX_MUTATIONS
        sr.ensure_date_fields(client, "P", {})
        self.assertEqual(client.writes, [])

    def test_dry_run_writes_nothing(self):
        client = FakeClient(corpus(), dry_run=True)
        out = run(client, status_update=True)
        self.assertEqual(client.writes, [])
        self.assertEqual(client.board, {})
        self.assertIn("would add #16", out)
        self.assertIn("would set #785 Tier -> Now", out)
        self.assertIn("would create date field Start", out)
        self.assertIn("would set #16 Target -> 2026-11-01", out)
        self.assertIn("would post status update", out)

    def test_status_and_archived_items_are_left_alone(self):
        board = {
            785: {"id": "PVTI_785", "values": {"Status": "Done", "Tier": "Later"}},
            16: {"id": "PVTI_16", "archived": True, "values": {"Tier": "Later"}},
            5: {"id": "PVTI_5", "values": {"Tier": "Later"}},  # outside the read window
        }
        client = FakeClient(corpus(), items=board, area_options=["racing"])
        out = run(client)
        self.assertEqual(client.board[785]["values"]["Status"], "Done")
        self.assertEqual(client.board[785]["values"]["Tier"], "Now")
        self.assertEqual(client.board[16]["values"], {"Tier": "Later"})
        self.assertEqual(client.board[5]["values"], {"Tier": "Later"})
        self.assertFalse(any(v.get("field") == "F_status" for _, v in client.writes))
        self.assertIn("skipped 2", out)

    def test_new_area_label_keeps_existing_option_ids(self):
        client = FakeClient(corpus(), area_options=["sync"])
        run(client)
        self.assertEqual(client.area_options, ["sync", "racing"])
        self.assertEqual(client.update_field_inputs[0]["id"], "o_sync")

    def test_budget_caps_the_run_and_the_next_run_continues(self):
        saved = sr.MAX_MUTATIONS
        sr.MAX_MUTATIONS = 4
        try:
            client = FakeClient(corpus(), area_options=["racing"])
            out = run(client)
            self.assertEqual(len(client.writes), 4)
            self.assertIn("continue on the next run", out)
            for _ in range(5):
                run(client)
        finally:
            sr.MAX_MUTATIONS = saved
        self.assertEqual(client.board[785]["values"].get("Tier"), "Now")
        self.assertEqual(sorted(client.board), [16, 785, 901])

    def test_a_new_issue_is_added_and_tiered_before_any_date_write(self):
        # #4162: the board holds the old issues with stale dates and lacks a new,
        # high-numbered one. In number order the old issues' dates spent the budget.
        issues = corpus()
        issues[4000] = issue(4000, ["priority: next", "area: racing"], title="Filed today")
        stale = {"Start": "2026-01-01", "Target": "2026-01-02"}
        board = {
            16: {"id": "PVTI_16", "values": dict(stale, **{"Tier": "Now", "Kind": "Epic", "Area": "racing",
                                                          "Progress %": 43.0, "Sub-issues done": "10 of 23"})},
            785: {"id": "PVTI_785", "values": dict(stale, **{"Tier": "Now", "Kind": "Issue", "Area": "racing"})},
            901: {"id": "PVTI_901", "values": dict(stale, **{"Tier": "Unranked", "Kind": "Epic"})},
        }
        saved = sr.MAX_MUTATIONS
        sr.MAX_MUTATIONS = 4
        try:
            client = FakeClient(issues, items=board, area_options=["racing"],
                                date_fields={"Start": "DATE", "Target": "DATE"})
            out = run(client)
        finally:
            sr.MAX_MUTATIONS = saved
        self.assertEqual(written_fields(client), [(4000, "add"), (4000, "Tier"), (4000, "Kind"), (4000, "Area")])
        items = sr.read_items(client, "openzigs", 1)
        self.assertEqual(items[4000]["values"], {"Tier": "Next", "Kind": "Issue", "Area": "racing"})
        self.assertEqual(items[16]["values"]["Target"], "2026-01-02")
        self.assertIn("write budget of 4 reached: 6 writes on 3 issues continue on the next run", out)
        self.assertIn("summary: added 1, changed 1, unchanged 0, skipped 3", out)

    def test_fields_are_written_by_class_across_the_run_newest_first(self):
        client = FakeClient(corpus(), area_options=["racing"])
        run(client)
        writes = written_fields(client)
        classes = [sr.WRITE_CLASS[None if f == "add" else f] for _, f in writes]
        self.assertEqual(classes, sorted(classes))
        self.assertEqual([n for n, f in writes if f == "add"], [901, 785, 16])

    def test_the_next_run_starts_with_the_deferred_add(self):
        saved = sr.MAX_MUTATIONS
        sr.MAX_MUTATIONS = 2
        try:
            client = FakeClient(corpus(), area_options=["racing"], date_fields={"Start": "DATE", "Target": "DATE"})
            run(client)
            self.assertEqual(written_fields(client), [(901, "add"), (785, "add")])
            client.writes.clear()
            run(client)
        finally:
            sr.MAX_MUTATIONS = saved
        self.assertEqual(written_fields(client), [(16, "add"), (901, "Tier")])

    def test_two_runs_on_consecutive_days_write_no_dates_on_the_second(self):
        client = FakeClient(corpus(), area_options=["racing"])
        run(client)
        self.assertIn((785, "Target"), written_fields(client))
        client.writes.clear()
        out = run(client, now=NOW + dt.timedelta(days=1))
        self.assertEqual(client.writes, [])
        self.assertIn("summary: added 0, changed 0, unchanged 3, skipped 0", out)
        # and the next Monday, a week further on, moves them once
        run(client, now=NOW + dt.timedelta(days=5))
        self.assertEqual(sorted(f for _, f in written_fields(client)), ["Start", "Target", "Target"])

    def test_waiting_for_follows_the_labels_and_clears_with_neither(self):
        # #4166, read back through the board's own read path.
        issues = corpus()
        issues[950] = issue(950, ["awaiting: device check"], title="Built, try it")
        issues[951] = issue(951, ["awaiting: owner"], title="Needs a ruling")
        issues[952] = issue(952, ["awaiting: owner", "awaiting: device check"], title="Both")
        issues[953] = issue(953, [], title="Neither")
        # #900 is closed and in the read window; its label went before it closed.
        board = {900: {"id": "PVTI_900", "values": {"Waiting for": "Your decision or action"}},
                 953: {"id": "PVTI_953", "values": {"Waiting for": "Check it works"}}}
        client = FakeClient(issues, items=board, area_options=["racing"])
        run(client)
        values = {n: item["values"].get("Waiting for") for n, item in sr.read_items(client, "openzigs", 1).items()}
        self.assertEqual((values[950], values[951], values[952]),
                         ("Check it works", "Your decision or action", "Check it works"))
        self.assertIsNone(values[953])
        self.assertIsNone(values[900])
        self.assertIsNone(values[785])

        # The owner answers #951 and #950 passes its check: the labels change, the field follows.
        issues[950]["labels"] = []
        issues[951]["labels"] = ["awaiting: device check"]
        client.writes.clear()
        run(client)
        values = {n: item["values"].get("Waiting for") for n, item in sr.read_items(client, "openzigs", 1).items()}
        self.assertIsNone(values[950])
        self.assertEqual(values[951], "Check it works")
        self.assertEqual(sorted(written_fields(client)), [(950, "Waiting for"), (951, "Waiting for")])

    def test_waiting_for_is_written_with_tier_and_area_before_dates(self):
        issues = corpus()
        issues[785]["labels"].append("awaiting: owner")
        stale = {"Start": "2026-01-01", "Target": "2026-01-02"}
        board = {
            16: {"id": "PVTI_16", "values": dict(stale, **{"Tier": "Now", "Kind": "Epic", "Area": "racing",
                                                          "Progress %": 40.0, "Sub-issues done": "10 of 23"})},
            785: {"id": "PVTI_785", "values": dict(stale, **{"Tier": "Now", "Kind": "Issue", "Area": "racing"})},
            901: {"id": "PVTI_901", "values": dict(stale, **{"Tier": "Unranked", "Kind": "Epic"})},
        }
        saved = sr.MAX_MUTATIONS
        sr.MAX_MUTATIONS = 1
        try:
            client = FakeClient(issues, items=board, area_options=["racing"],
                                date_fields={"Start": "DATE", "Target": "DATE"})
            run(client)
        finally:
            sr.MAX_MUTATIONS = saved
        self.assertEqual(written_fields(client), [(785, "Waiting for")])

    def test_a_board_without_the_field_is_not_written(self):
        issues = corpus()
        issues[785]["labels"].append("awaiting: owner")
        client = FakeClient(issues, area_options=["racing"], waiting_field=False)
        run(client)
        self.assertNotIn("Waiting for", client.board[785]["values"])
        self.assertFalse(any(v.get("field") == "F_waiting" for _, v in client.writes))

    def test_status_update_posted_once_a_week(self):
        client = FakeClient(corpus(), area_options=["racing"],
                            updates=[{"createdAt": "2026-10-10T00:00:00Z", "status": "AT_RISK"}])
        out = run(client, status_update=True)
        self.assertEqual(client.posted, [])
        self.assertIn("status update: skipped", out)
        client.updates = [{"createdAt": "2026-10-01T00:00:00Z", "status": "AT_RISK"}]
        run(client, status_update=True)
        self.assertEqual(len(client.posted), 1)
        self.assertEqual(client.posted[0]["status"], "AT_RISK")
        self.assertIn("#900", client.posted[0]["body"])

    def test_no_status_update_without_the_flag(self):
        client = FakeClient(corpus(), area_options=["racing"])
        run(client)
        self.assertEqual(client.posted, [])


class Order(unittest.TestCase):
    def test_add_then_placing_fields_then_progress_then_dates(self):
        planned = [(3, "Target", "x"), (3, "Tier", "Now"), (9, "Start", "x"), (2, sr.ADD, "I_2"),
                   (9, "Progress %", 5), (9, "Area", "racing"), (2, "Kind", "Bug"), (9, sr.ADD, "I_9")]
        self.assertEqual([(n, f) for n, f, _ in sr.in_priority_order(planned)],
                         [(9, None), (2, None), (9, "Area"), (3, "Tier"), (2, "Kind"),
                          (9, "Progress %"), (9, "Start"), (3, "Target")])


class HourlyCap(unittest.TestCase):
    def test_writes_past_the_hourly_cap_wait_for_the_hour(self):
        clock = [0.0]
        client = FakeClient(corpus())
        client.clock = lambda: clock[0]
        client.sleep = lambda s: clock.__setitem__(0, clock[0] + s)
        saved = sr.HOURLY_WRITE_CAP, sr.MUTATION_INTERVAL_S
        sr.HOURLY_WRITE_CAP, sr.MUTATION_INTERVAL_S = 3, 1.0
        started = []
        out = io.StringIO()
        try:
            with redirect_stdout(out):
                for n in range(5):
                    client.mutate("status %d" % n, sr.STATUS_UPDATE)
                    started.append(client._recent[-1])
        finally:
            sr.HOURLY_WRITE_CAP, sr.MUTATION_INTERVAL_S = saved
        self.assertEqual(started[:3], [1.0, 2.0, 3.0])  # one a second
        self.assertEqual(started[3:], [3601.0, 3602.0])  # then an hour after the first
        self.assertEqual(len(client.posted), 5)
        self.assertIn("pausing 3598 s: 3 writes in the last hour", out.getvalue())


class RunBudget(unittest.TestCase):
    def test_a_run_never_outlasts_the_apps_one_hour_token(self):
        # The workflow's App token expires an hour after it is minted. A run
        # that hit the hourly cap would pause until the hour is up and then
        # write with an expired token, so the run's budget must not reach it.
        self.assertLessEqual(sr.MAX_MUTATIONS, sr.HOURLY_WRITE_CAP)
        self.assertLess(sr.MAX_MUTATIONS * sr.MUTATION_INTERVAL_S, 3600)

    def test_retry_pauses_fit_the_jobs_30_minutes(self):
        # 450 writes took about 12 minutes on run 48373039570 (1.6 s each); the
        # pauses for retries (#4169) come on top, inside timeout-minutes: 30.
        self.assertLess(sr.MAX_MUTATIONS * 1.6 + sr.RETRY_WAIT_BUDGET_S, 30 * 60)


def http_error(code, reason, body=b"", headers=None):
    import urllib.error
    return urllib.error.HTTPError(sr.API_URL, code, reason, headers or {}, io.BytesIO(body))


class Response(io.BytesIO):
    """What urlopen returns: a readable body, a context manager, and headers."""

    def __init__(self, payload, headers=None):
        super().__init__(json.dumps(payload).encode())
        self.headers = headers or {}


class Retry(unittest.TestCase):
    """#4169: a transient failure is sent again; anything else fails as before."""

    def client_answering(self, *answers):
        """A real Client whose urlopen raises or returns each answer in turn."""
        import urllib.request
        sent = []

        def urlopen(request, timeout):
            answer = answers[len(sent)]
            sent.append(request)
            if isinstance(answer, BaseException):
                raise answer
            return answer

        saved = urllib.request.urlopen
        urllib.request.urlopen = urlopen
        self.addCleanup(setattr, urllib.request, "urlopen", saved)
        client = sr.Client("t", False)
        client.paused = []
        client.sleep = client.paused.append
        client.sent = sent
        return client

    def query(self, client):
        out = io.StringIO()
        with redirect_stdout(out):
            return client.query("query{viewer{login}}"), out.getvalue()

    def test_one_503_then_success_is_written_and_read_back_through_the_board(self):
        # The 2026-12-08 run: one 503 with an empty body, part-way through the writes.
        client = FakeClient(corpus())
        paused = []
        client.sleep = paused.append
        real, failed = client._send, []

        def send(query, variables):
            if query is sr.SET_VALUE and not failed:
                failed.append(variables)
                raise sr.http_failure(http_error(503, "Service Unavailable"), 0)
            return real(query, variables)

        client._send = send
        out = run(client)
        self.assertEqual(paused, [sr.RETRY_PAUSE_S])
        self.assertIn("retrying in 5 s: GitHub API HTTP 503 Service Unavailable", out)
        # Read back through the board's own read path: the write the 503 met is there.
        items = sr.read_items(client, "openzigs", 1)
        self.assertEqual(items[16]["values"], {"Tier": "Now", "Kind": "Epic", "Area": "racing",
                                               "Progress %": 43.0, "Sub-issues done": "10 of 23",
                                               "Start": "2026-08-30", "Target": "2026-11-01"})
        retried = failed[0]
        number = next(n for n, i in items.items() if i["id"] == retried["item"])
        self.assertIn(FIELD_NAMES[retried["field"]], items[number]["values"])

    def test_502_503_504_and_a_reset_are_sent_again_with_a_growing_pause(self):
        import urllib.error
        client = self.client_answering(
            http_error(502, "Bad Gateway"), http_error(504, "Gateway Timeout"),
            urllib.error.URLError(ConnectionResetError(54, "Connection reset by peer")),
            Response({"data": {"viewer": {"login": "bot"}}}))
        data, out = self.query(client)
        self.assertEqual(data, {"viewer": {"login": "bot"}})
        self.assertEqual(client.paused, [5, 10, 20])
        self.assertIn("retrying in 20 s: GitHub API connection reset", out)
        # A reset while the response is read reaches us unwrapped.
        client = self.client_answering(ConnectionResetError(), Response({"data": {}}))
        self.assertEqual(self.query(client)[0], {})
        self.assertEqual(client.paused, [5])

    def test_it_gives_up_after_max_attempts_and_fails_as_before(self):
        client = self.client_answering(*[http_error(503, "Service Unavailable")] * sr.MAX_ATTEMPTS)
        with self.assertRaises(sr.GraphQLError) as caught:
            self.query(client)
        self.assertIs(type(caught.exception), sr.GraphQLError)
        self.assertEqual(str(caught.exception), "GitHub API HTTP 503 Service Unavailable (gave up after 4 tries)")
        self.assertEqual(len(client.sent), sr.MAX_ATTEMPTS)
        self.assertEqual(client.paused, [5, 10, 20])

    def test_other_failures_are_not_sent_again(self):
        import urllib.error
        for error in (http_error(500, "Internal Server Error"), http_error(401, "Unauthorized"),
                      http_error(403, "Forbidden", b'{"message":"Resource not accessible by integration"}'),
                      urllib.error.URLError("Name or service not known"),
                      Response({"errors": [{"message": "Could not resolve to a node"}]})):
            client = self.client_answering(error, Response({"data": {}}))
            with self.assertRaises(sr.GraphQLError):
                self.query(client)
            self.assertEqual((len(client.sent), client.paused), (1, []))

    def test_a_secondary_rate_limit_waits_retry_after(self):
        limited = b'{"message":"You have exceeded a secondary rate limit. Please wait a few minutes."}'
        client = self.client_answering(http_error(403, "Forbidden", limited, {"retry-after": "37"}),
                                       Response({"data": {"ok": 1}}))
        self.assertEqual(self.query(client)[0], {"ok": 1})
        self.assertEqual(client.paused, [37])
        # The message alone is enough, and the pause is then a minute.
        client = self.client_answering(http_error(403, "Forbidden", limited), Response({"data": {"ok": 1}}))
        self.assertEqual(self.query(client)[0], {"ok": 1})
        self.assertEqual(client.paused, [60])

    def test_a_200_with_the_rate_limit_error_waits_a_minute_then_longer(self):
        error = {"errors": [{"message": "You have exceeded a secondary rate limit."}]}
        client = self.client_answering(Response(error), Response(error), Response({"data": {"ok": 1}}))
        self.assertEqual(self.query(client)[0], {"ok": 1})
        self.assertEqual(client.paused, [60, 120])
        # retry-after on the 200 is honoured too.
        client = self.client_answering(Response(error, {"retry-after": "3"}), Response({"data": {"ok": 1}}))
        self.assertEqual(self.query(client)[0], {"ok": 1})
        self.assertEqual(client.paused, [3])

    def test_server_wait(self):
        self.assertEqual(sr.server_wait({"retry-after": "12"}, 1000), 12)
        self.assertEqual(sr.server_wait({"x-ratelimit-remaining": "0", "x-ratelimit-reset": "1090"}, 1000), 90)
        self.assertEqual(sr.server_wait({"x-ratelimit-remaining": "0", "x-ratelimit-reset": "900"}, 1000), 0)
        self.assertIsNone(sr.server_wait({"x-ratelimit-remaining": "3", "x-ratelimit-reset": "1090"}, 1000))
        self.assertIsNone(sr.server_wait({"retry-after": "Wed, 21 Oct 2026 07:28:00 GMT"}, 1000))
        self.assertIsNone(sr.server_wait({}, 1000))
        self.assertIsNone(sr.server_wait(None, 1000))

    def test_a_wait_past_the_runs_allowance_fails_now(self):
        # A primary limit's reset can be most of an hour away: past the token's life.
        error = {"errors": [{"type": "RATE_LIMITED", "message": "API limit exceeded"}]}
        client = self.client_answering(
            Response(error, {"x-ratelimit-remaining": "0", "x-ratelimit-reset": str(int(time.time()) + 3000)}))
        with self.assertRaises(sr.GraphQLError) as caught:
            self.query(client)
        self.assertIn("pause would pass the run's 600 s for retries", str(caught.exception))
        self.assertEqual(client.paused, [])
        # The allowance is for the whole run, not each request.
        client = self.client_answering(*[http_error(503, "x", headers={"retry-after": "250"})] * 3)
        with self.assertRaises(sr.GraphQLError):
            self.query(client)
        self.assertEqual(client.paused, [250, 250])

    def test_a_create_is_not_sent_again_after_a_5xx_but_is_after_a_rate_limit(self):
        client = self.client_answering(http_error(502, "Bad Gateway"))
        with self.assertRaises(sr.GraphQLError) as caught, redirect_stdout(io.StringIO()):
            client.mutate("post status update", sr.STATUS_UPDATE)
        self.assertIn("a create is not sent twice", str(caught.exception))
        self.assertEqual((len(client.sent), client.paused), (1, []))
        client = self.client_answering(http_error(403, "Forbidden", headers={"retry-after": "2"}),
                                       Response({"data": {"createProjectV2Field": {}}}))
        with redirect_stdout(io.StringIO()):
            self.assertEqual(client.mutate("create date field Start", sr.CREATE_DATE_FIELD),
                             {"createProjectV2Field": {}})
        self.assertEqual(client.paused, [2])


class Token(unittest.TestCase):
    def test_missing_token_is_refused(self):
        saved = {k: os.environ.pop(k, None) for k in ("GH_TOKEN", "GITHUB_TOKEN")}
        try:
            err = io.StringIO()
            from contextlib import redirect_stderr
            with redirect_stderr(err):
                self.assertEqual(sr.main(["--org", "o", "--project", "1"]), 2)
            self.assertIn("GH_TOKEN", err.getvalue())
        finally:
            for k, v in saved.items():
                if v is not None:
                    os.environ[k] = v

    def test_an_http_error_never_carries_the_token(self):
        import urllib.error
        import urllib.request

        secret = "ghs_secretvalue123"

        def fail(request, timeout):
            raise urllib.error.HTTPError(sr.API_URL, 401, "Unauthorized", {}, io.BytesIO(b'{"message":"Bad credentials"}'))

        saved = urllib.request.urlopen
        urllib.request.urlopen = fail
        try:
            with self.assertRaises(sr.GraphQLError) as caught:
                sr.Client(secret, False).query("query{viewer{login}}")
        finally:
            urllib.request.urlopen = saved
        self.assertIn("401 Bad credentials", str(caught.exception))
        self.assertNotIn(secret, str(caught.exception))

    def test_an_http_error_with_no_body_names_its_reason(self):
        import urllib.error
        import urllib.request

        def fail(request, timeout):
            raise urllib.error.HTTPError(sr.API_URL, 503, "Service Unavailable", {}, io.BytesIO(b""))

        saved = urllib.request.urlopen
        urllib.request.urlopen = fail
        try:
            with self.assertRaises(sr.GraphQLError) as caught:
                # One send: Retry covers what query makes of it after its tries (#4169).
                sr.Client("t", False)._send("query{viewer{login}}", {})
        finally:
            urllib.request.urlopen = saved
        self.assertEqual(str(caught.exception), "GitHub API HTTP 503 Service Unavailable")


class Failure(unittest.TestCase):
    """#4162: the 2026-12-08 run ended in exit 1; every failure names itself last."""

    def main_with(self, client, token="ghs_secretvalue123"):
        from contextlib import redirect_stderr
        saved_client, saved_env = sr.Client, os.environ.get("GH_TOKEN")
        sr.Client = lambda _token, _dry_run: client
        os.environ["GH_TOKEN"] = token
        err = io.StringIO()
        try:
            with redirect_stdout(io.StringIO()), redirect_stderr(err):
                code = sr.main(["--org", "openzigs", "--project", "1"])
        finally:
            sr.Client = saved_client
            if saved_env is None:
                os.environ.pop("GH_TOKEN")
            else:
                os.environ["GH_TOKEN"] = saved_env
        return code, err.getvalue()

    def failing_on_writes(self, error):
        client = FakeClient(corpus(), area_options=["racing"], date_fields={"Start": "DATE", "Target": "DATE"})
        sr.MUTATION_INTERVAL_S = 0
        real = client._post

        def post(query, variables):
            if query is sr.SET_VALUE:
                raise error
            return real(query, variables)

        client._post = post
        return client

    def test_a_graphql_error_is_the_last_line(self):
        code, err = self.main_with(self.failing_on_writes(
            sr.GraphQLError("Something went wrong while executing your query.")))
        self.assertEqual(code, 1)
        self.assertEqual(err.strip().splitlines()[-1],
                         "sync-roadmap: failed with 4 writes sent: GraphQLError: "
                         "Something went wrong while executing your query.")

    def test_any_other_exception_says_its_class_and_never_the_token(self):
        code, err = self.main_with(self.failing_on_writes(
            ValueError("Invalid header value b'bearer ghs_secretvalue123\\n'")), token="ghs_secretvalue123\n")
        self.assertEqual(code, 1)
        self.assertIn("failed with 4 writes sent: ValueError: Invalid header value b'bearer [token]\\n'", err)
        self.assertNotIn("ghs_secretvalue123", err)


if __name__ == "__main__":
    unittest.main(verbosity=1)
