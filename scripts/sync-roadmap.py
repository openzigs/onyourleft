#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Keep the "On Your Left roadmap" GitHub Project in step with the issues -- #1348.
#
# Run: python3 -I scripts/sync-roadmap.py --org openzigs --project 1 [--dry-run] [--status-update]
#
# The token comes from GH_TOKEN or GITHUB_TOKEN. It is put in one request header
# and nowhere else: never printed, never logged, never in an error message.
# Standard library only -- no dependency, nothing to install.
#
# What it does, in order (docs/roadmap-board.md is the reader's version):
#   1. Reads every issue in openzigs/onyourleft that is open, closed in the last
#      30 days, or a closed epic -- labels, state, parent, subIssuesSummary --
#      paged by 100, plus any ancestor outside that set (for Tier inheritance).
#      Pull requests are not issues and are never read or added.
#   2. Reads every item already on the board, once, into a map.
#   3. ADDS every open issue and every closed epic that is not on the board.
#      Never deletes, never archives, never touches an archived item.
#   4. SETS Tier, Kind, Area, Waiting for (#4166), Progress % and Sub-issues
#      done, only where the value differs, and on epics and their direct sub-issues the dates Start and Target (#1391),
#      from the sub-issues' closes, so the Roadmap view draws bars. NEVER touches
#      Status: GitHub's built-in workflows own it. Steps 3 and 4 are planned for
#      the whole run and then written in priority order (#4162): adds, then Tier,
#      Kind, Area and Waiting for, then progress, then dates, newest issue first in each.
#   5. With --status-update, posts a weekly status update unless one was posted
#      in the last 6 days. It lists the open issues with no `area:` label, the
#      Unranked ones (docs/agents/filing-issues.md) and the open epics with no
#      recent progress, and every run prints the label gaps' count.
#
# A request that meets HTTP 502, 503 or 504, a connection reset or GitHub's
# secondary rate limit is sent again after a growing pause, or after the pause
# GitHub names, a few times and within a run-wide allowance; then the run fails
# as before (#4169). A create (a field, the status update) is not sent again
# after a 5xx or a reset, which can follow a create that went through.
#
# Writes are throttled to about one a second and to 450 in any hour (GitHub's
# secondary limit is 80 content-creating requests a minute and 500 an hour), and
# capped at MAX_MUTATIONS a run; whatever the cap leaves carries on the next
# night. Projected dates are rounded up to a Sunday, so an unchanged forecast is
# written once a week, not every night (#4162). Running it
# twice changes nothing the second time: addProjectV2ItemById on an issue that is
# already on the board returns the SAME item (measured 2026-10-14 on #1348: two
# calls, one item id, one createdAt), and every field write is skipped when the
# board already holds the value.
#
# Everything that decides a value is a pure function above the `--- I/O ---`
# line, tested by scripts/sync-roadmap.test.py.

import argparse
import collections
import datetime as dt
import json
import os
import sys
import time
import urllib.error
import urllib.request

REPO_OWNER = "openzigs"
REPO_NAME = "onyourleft"
CLOSED_WINDOW_DAYS = 30
# One hour's worth of HOURLY_WRITE_CAP, and no more: the App installation token
# the workflow mints is good for one hour (GitHub's documented lifetime), and a
# run that waited out the hourly cap would send its 451st write with an expired
# token (HTTP 401). 450 writes are about 12 minutes of job at the measured pace.
# A full first fill therefore takes a few nights, newest issue and missing
# issues first (#4162).
MAX_MUTATIONS = 450
MUTATION_INTERVAL_S = 1.0
# GitHub's secondary limit is 500 content-creating requests an hour; at the
# pause above a run reaches that in about 13 minutes, so it then waits.
HOURLY_WRITE_CAP = 450
# Retries (#4169): each request is sent at most MAX_ATTEMPTS times. The pause
# before a retry doubles each time from RETRY_PAUSE_S, or from
# RATE_LIMIT_PAUSE_S on a secondary rate limit (GitHub: "wait for at least one
# minute"), unless GitHub names one. A run pauses for at most
# RETRY_WAIT_BUDGET_S in all, so that its ~12 minutes of writes and its waits
# stay inside the job's 30-minute timeout and the token's hour.
MAX_ATTEMPTS = 4
RETRY_PAUSE_S = 5
RATE_LIMIT_PAUSE_S = 60
RETRY_WAIT_BUDGET_S = 600
TRANSIENT_STATUSES = (502, 503, 504)
STATUS_UPDATE_MIN_AGE_DAYS = 6
STATUS_UPDATE_WINDOW_DAYS = 7
STATUS_LIST_CAP = 40
PACE_WINDOW_DAYS = 28
PACE_FALLBACK_DAYS = 90
# Two years, in whole weeks so that a capped date moves on the same day as the rest (#4162).
TARGET_CAP_WEEKS = 104

# Precedence is the field's option order: the first of these an issue carries
# wins. `priority: high` is the owner's device-check list (#733).
TIER_BY_LABEL = (
    ("priority: now", "Now"),
    ("priority: next", "Next"),
    ("priority: later", "Later"),
    ("priority: high", "Device check"),
)
UNRANKED = "Unranked"
AREA_PREFIX = "area:"

# The Waiting on you view is grouped by Waiting for (#4166). The first of these
# an issue carries wins: a device check outranks a decision, so an issue with
# both labels is "Check it works". Neither label: the field is cleared.
WAITING_FOR_BY_LABEL = (
    ("awaiting: device check", "Check it works"),
    ("awaiting: owner", "Your decision or action"),
)

TIER = "Tier"
KIND = "Kind"
AREA = "Area"
WAITING_FOR = "Waiting for"
PROGRESS = "Progress %"
SUBS_DONE = "Sub-issues done"
START = "Start"
TARGET = "Target"
# The order fields are written in, and the only fields this script ever writes.
MANAGED_FIELDS = (TIER, KIND, AREA, WAITING_FOR, PROGRESS, SUBS_DONE, START, TARGET)
NUMBER_FIELDS = (PROGRESS,)
TEXT_FIELDS = (SUBS_DONE,)
# Written on epics and their direct sub-issues only, as "YYYY-MM-DD"; created by the script when missing.
DATE_FIELDS = (START, TARGET)


# --- Decisions (pure) ---------------------------------------------------------


def own_tier(labels):
    """The Tier an issue's own `priority:` labels give it, or None."""
    names = set(labels)
    for label, tier in TIER_BY_LABEL:
        if label in names:
            return tier
    return None


def resolve_tier(number, issues):
    """Own label first, else the nearest ancestor's, else Unranked.

    `issues` maps number -> issue dict. A parent that is not in the map ends the
    walk, and so does a cycle, which GitHub should not allow but costs nothing
    to refuse.
    """
    seen = set()
    current = issues.get(number)
    while current is not None and current["number"] not in seen:
        seen.add(current["number"])
        tier = own_tier(current["labels"])
        if tier is not None:
            return tier
        parent = current.get("parent")
        current = issues.get(parent) if parent is not None else None
    return UNRANKED


def kind_of(issue):
    labels = set(issue["labels"])
    if "epic" in labels:
        return "Epic"
    if issue["title"].lstrip().lower().startswith("spike"):
        return "Spike"
    if "bug" in labels:
        return "Bug"
    return "Issue"


def area_of(labels):
    """`area: racing` -> `racing`. Several: the first by name, so it is stable."""
    areas = sorted(
        label[len(AREA_PREFIX):].strip()
        for label in labels
        if label.startswith(AREA_PREFIX) and label[len(AREA_PREFIX):].strip()
    )
    return areas[0] if areas else None


def waiting_for(labels):
    """The Waiting for option the `awaiting:` labels give, or None, which clears it."""
    names = set(labels)
    for label, value in WAITING_FOR_BY_LABEL:
        if label in names:
            return value
    return None


def progress_of(summary):
    """(Progress %, Sub-issues done) from subIssuesSummary; (None, None) clears."""
    if not summary or not summary.get("total"):
        return None, None
    return (
        summary["percentCompleted"],
        "%d of %d" % (summary["completed"], summary["total"]),
    )


def is_epic(issue):
    return "epic" in issue["labels"]


def _date(value):
    return parse_time(value).date()


def start_of(epic):
    """The earliest createdAt of the epic and its sub-issues, as "YYYY-MM-DD"."""
    return min(_date(i["createdAt"]) for i in [epic] + epic.get("subs", [])).isoformat()


def _closed_since(subs, now, days):
    since = now - dt.timedelta(days=days)
    return sum(
        1 for s in subs if s["state"] == "CLOSED" and s.get("closedAt") and parse_time(s["closedAt"]) >= since
    )


def _weeks_for(k, subs, now):
    """Weeks until the k-th open sub-issue is done at the epic's pace; None with no pace.

    The pace is the closes in the last 28 days / 4 a week, else the last 90
    days' / (90/7). Integer arithmetic, so a pace like 7/90 a week rounds exactly.
    """
    recent = _closed_since(subs, now, PACE_WINDOW_DAYS)
    if recent:
        return -(-k * (PACE_WINDOW_DAYS // 7) // recent)
    slow = _closed_since(subs, now, PACE_FALLBACK_DAYS)
    if not slow:
        return None
    return -(-k * PACE_FALLBACK_DAYS // (7 * slow))


def week_end(day):
    """The Sunday on or after `day`: the ISO week's last day.

    Every projected date is rounded up to one (#4162), so a forecast that has not
    changed gives the same date on all seven days of a week and the board is
    written once a week, not every night.
    """
    return day + dt.timedelta(days=6 - day.weekday())


def _ahead(now, weeks):
    return week_end(now.date() + dt.timedelta(weeks=min(weeks, TARGET_CAP_WEEKS)))


def target_of(epic, now):
    """The projected end, as "YYYY-MM-DD"; None (cleared) when nothing has closed in 90 days.

    Closed: the epic's own close. Open: today + ceil(open sub-issues / weekly
    pace) weeks, capped at TARGET_CAP_WEEKS ahead, rounded up to the week's end:
    the same as its last open sub-issue's Target, see sub_dates.
    """
    if epic["state"] == "CLOSED":
        return _date(epic["closedAt"]).isoformat()
    subs = epic.get("subs", [])
    open_count = sum(1 for s in subs if s["state"] == "OPEN")
    if open_count == 0:
        return week_end(now.date()).isoformat()
    weeks = _weeks_for(open_count, subs, now)
    return None if weeks is None else _ahead(now, weeks).isoformat()


TIER_ORDER = ("Now", "Next", "Later", "Device check", UNRANKED)


def sub_dates(epic, lookup, now):
    """{sub-issue number: {Start, Target}} for an epic's direct sub-issues (#1391).

    Closed: createdAt to closedAt. Open, in order of own tier (Now, Next, Later)
    before an inherited one, then the resolved tier, then number: the k-th gets
    Target today + ceil(k / pace) weeks (capped, rounded up to the week's end,
    see week_end), Start = Target - 7 days or its
    createdAt if later. With no pace the Target is None (cleared) and Start is
    createdAt. A sub-issue that is itself an epic counts in the order but is
    written by desired_fields as an epic, so its own dates win.
    """
    subs = epic.get("subs", [])
    dates = {}
    for s in subs:
        if s["state"] == "CLOSED" and s.get("closedAt"):
            dates[s["number"]] = {START: _date(s["createdAt"]).isoformat(), TARGET: _date(s["closedAt"]).isoformat()}

    def order(s):
        known = lookup.get(s["number"])
        own = own_tier(known["labels"]) if known else None
        return (own is None, TIER_ORDER.index(resolve_tier(s["number"], lookup)), s["number"])

    pace_subs = epic.get("subs", [])
    for k, s in enumerate(sorted((s for s in subs if s["state"] == "OPEN"), key=order), start=1):
        created = _date(s["createdAt"])
        weeks = _weeks_for(k, pace_subs, now)
        if weeks is None:
            dates[s["number"]] = {START: created.isoformat(), TARGET: None}
            continue
        target = _ahead(now, weeks)
        dates[s["number"]] = {START: max(target - dt.timedelta(days=7), created).isoformat(),
                              TARGET: target.isoformat()}
    return dates


def no_recent_progress(issues, now):
    """Open epics whose Target is cleared: open sub-issues, none closed in 90 days."""
    return sorted(
        (i for i in issues if is_epic(i) and i["state"] == "OPEN" and target_of(i, now) is None),
        key=lambda i: i["number"],
    )


def desired_fields(issue, issues, now, dates=None):
    """Every managed field. Start and Target come only for an epic and for a sub-issue
    of one (`dates`, from sub_dates); on anything else they are absent, so untouched."""
    progress, done = progress_of(issue.get("summary"))
    desired = {
        TIER: resolve_tier(issue["number"], issues),
        KIND: kind_of(issue),
        AREA: area_of(issue["labels"]),
        WAITING_FOR: waiting_for(issue["labels"]),
        PROGRESS: progress,
        SUBS_DONE: done,
    }
    if is_epic(issue):
        desired[START] = start_of(issue)
        desired[TARGET] = target_of(issue, now)
    elif dates and issue["number"] in dates:
        desired.update(dates[issue["number"]])
    return desired


def _same(field, want, have):
    if want is None or have is None:
        return want is None and have is None
    if field in NUMBER_FIELDS:
        return float(want) == float(have)
    return want == have


def field_changes(desired, current):
    """[(field, value)] for every desired managed field whose value differs; None clears."""
    return [
        (field, desired[field])
        for field in MANAGED_FIELDS
        if field in desired and not _same(field, desired[field], current.get(field))
    ]


# The order a run spends its write budget in (#4162), whole run first, not issue
# by issue: putting a missing issue on the board, then the fields that place it
# (Tier, Kind, Area, Waiting for), then its progress, then the dates last. Within a class the
# newest issue goes first, so a budget that runs out leaves the oldest work.
ADD = None  # the field of a planned write that adds the issue to the board
WRITE_CLASS = {ADD: 0, TIER: 1, KIND: 1, AREA: 1, WAITING_FOR: 1, PROGRESS: 2, SUBS_DONE: 2, START: 3, TARGET: 3}


def in_priority_order(planned):
    """[(number, field, value)] sorted by WRITE_CLASS, then newest issue, then field order."""
    return sorted(planned, key=lambda w: (WRITE_CLASS[w[1]], -w[0],
                                          -1 if w[1] is ADD else MANAGED_FIELDS.index(w[1])))


def should_add(issue):
    """Open issues, and epics whatever their state."""
    return issue["state"] == "OPEN" or "epic" in issue["labels"]


def in_read_window(issue, now):
    """Open, closed within the window, or a closed epic."""
    if issue["state"] == "OPEN" or "epic" in issue["labels"]:
        return True
    closed = parse_time(issue.get("closedAt"))
    return closed is not None and now - closed <= dt.timedelta(days=CLOSED_WINDOW_DAYS)


def missing_area_options(issues, options):
    """Area names some issue needs that the field has no option for, sorted."""
    have = set(options)
    return sorted({a for a in (area_of(i["labels"]) for i in issues) if a and a not in have})


def parse_time(value):
    if not value:
        return None
    return dt.datetime.fromisoformat(value.replace("Z", "+00:00"))


def status_update_due(last_created_at, now):
    last = parse_time(last_created_at)
    return last is None or now - last >= dt.timedelta(days=STATUS_UPDATE_MIN_AGE_DAYS)


def status_update_status(last_status):
    """Carry the owner's last setting forward; On track when there is none."""
    return last_status or "ON_TRACK"


def _issue_lines(issues):
    lines = ["- #%d %s" % (i["number"], i["title"]) for i in issues[:STATUS_LIST_CAP]]
    if len(issues) > STATUS_LIST_CAP:
        lines.append("- and %d more" % (len(issues) - STATUS_LIST_CAP))
    return lines or ["- none"]


def label_gaps(issues):
    """Open issues the board cannot place: (no `area:` label, Unranked), each by number.

    docs/agents/filing-issues.md is what every issue should carry. An epic needs
    its own `priority:` label; any other issue may take its Tier from its epic.
    """
    lookup = {i["number"]: i for i in issues}
    open_issues = sorted((i for i in issues if i["state"] == "OPEN"), key=lambda i: i["number"])
    no_area = [i for i in open_issues if area_of(i["labels"]) is None]
    unranked = [i for i in open_issues if resolve_tier(i["number"], lookup) == UNRANKED]
    return no_area, unranked


def status_update_body(issues, now):
    """Written from the issues alone: what closed in the last 7 days, what is Now."""
    since = now - dt.timedelta(days=STATUS_UPDATE_WINDOW_DAYS)
    closed = sorted(
        (
            i
            for i in issues
            if i["state"] == "CLOSED"
            and parse_time(i.get("closedAt")) is not None
            and parse_time(i["closedAt"]) >= since
        ),
        key=lambda i: i["number"],
    )
    current = sorted(
        (i for i in issues if i["state"] == "OPEN" and "priority: now" in i["labels"]),
        key=lambda i: i["number"],
    )
    return "\n".join(
        ["**Week to %s.** Written by scripts/sync-roadmap.py from the issues." % now.date().isoformat(),
         "",
         "**Closed in the last 7 days (%d)**" % len(closed)]
        + _issue_lines(closed)
        + ["", "**`priority: now` (%d)**" % len(current)]
        + _issue_lines(current)
        + _gap_lines(issues)
        + _stalled_lines(issues, now)
    )


def _gap_lines(issues):
    """The label gaps, as a section only when there are any."""
    no_area, unranked = label_gaps(issues)
    lines = []
    if no_area:
        lines += ["", "**Needs an `area:` label (%d)**" % len(no_area)] + _issue_lines(no_area)
    if unranked:
        lines += ["", "**Unranked: no `priority:` label, own or its epic's (%d)**" % len(unranked)]
        lines += _issue_lines(unranked)
    return lines


def _stalled_lines(issues, now):
    """The open epics with no Target, as a section only when there are any."""
    stalled = no_recent_progress(issues, now)
    if not stalled:
        return []
    return ["", "**No recent progress: no sub-issue closed in 90 days, so no Target (%d)**" % len(stalled)] + \
        _issue_lines(stalled)


def gaps_line(issues):
    no_area, unranked = label_gaps(issues)
    return "labels: %d open without an area, %d unranked" % (len(no_area), len(unranked))


def summary_line(counts):
    return "summary: added %d, changed %d, unchanged %d, skipped %d" % (
        counts["added"],
        counts["changed"],
        counts["unchanged"],
        counts["skipped"],
    )


# --- I/O ----------------------------------------------------------------------

API_URL = "https://api.github.com/graphql"


class GraphQLError(RuntimeError):
    pass


class Retryable(GraphQLError):
    """A failure GitHub says will pass: a 5xx or reset, or a rate limit (`limited`).

    `wait` is the pause GitHub named in seconds, or None when it named none.
    """

    def __init__(self, message, limited=False, wait=None):
        super().__init__(message)
        self.limited = limited
        self.wait = wait


def server_wait(headers, now):
    """The seconds GitHub asks for before a retry, or None when it names none.

    `retry-after` first; else, when `x-ratelimit-remaining` is 0, until
    `x-ratelimit-reset` (UTC epoch seconds), as GitHub's rate-limit docs say.
    """
    if headers is None:
        return None
    after = (headers.get("retry-after") or "").strip()
    if after.isdigit():
        return int(after)
    reset = (headers.get("x-ratelimit-reset") or "").strip()
    if (headers.get("x-ratelimit-remaining") or "").strip() == "0" and reset.isdigit():
        return max(0, int(reset) - int(now))
    return None


def _rate_limited(message):
    return "rate limit" in message.lower()


def http_failure(error, now):
    """The exception an HTTP error status becomes: Retryable when it will pass."""
    # The status and GitHub's own message; never the request, whose headers
    # hold the token.
    try:
        message = json.load(error).get("message", "")
    except (ValueError, AttributeError):
        message = ""
    text = "GitHub API HTTP %d %s" % (error.code, message or error.reason or "")
    headers = error.headers
    if error.code in TRANSIENT_STATUSES:
        return Retryable(text, wait=server_wait(headers, now))
    # A secondary rate limit is HTTP 403 (or 429) with a message saying so,
    # and usually retry-after.
    if error.code in (403, 429) and (_rate_limited(message) or (headers is not None and headers.get("retry-after"))):
        return Retryable(text, limited=True, wait=server_wait(headers, now))
    return GraphQLError(text)


def errors_failure(errors, headers, now):
    """The exception a 200 with `errors` becomes: Retryable on a rate limit."""
    text = "; ".join(e.get("message", "?") for e in errors)
    if any(e.get("type") == "RATE_LIMITED" or _rate_limited(e.get("message", "")) for e in errors):
        return Retryable(text, limited=True, wait=server_wait(headers, now))
    return GraphQLError(text)


def retry_pause(error, attempt):
    """Seconds before sending again, after failed attempt number `attempt` (0 = the first)."""
    if error.wait is not None:
        return error.wait
    return (RATE_LIMIT_PAUSE_S if error.limited else RETRY_PAUSE_S) * 2 ** attempt


class Client:
    def __init__(self, token, dry_run):
        self._token = token
        self.dry_run = dry_run
        self.mutations = 0
        self._last = 0.0
        self._recent = collections.deque()  # when each write in the last hour started
        self.clock = time.monotonic
        self.sleep = time.sleep
        self.waited = 0  # seconds paused for retries this run (#4169)

    def _post(self, query, variables):
        """_send, sent again after a pause while the failure is one that passes (#4169)."""
        for attempt in range(MAX_ATTEMPTS):
            try:
                return self._send(query, variables)
            except Retryable as error:
                if query in NOT_RESENT and not error.limited:
                    raise GraphQLError("%s (a create is not sent twice)" % error) from None
                if attempt + 1 == MAX_ATTEMPTS:
                    raise GraphQLError("%s (gave up after %d tries)" % (error, MAX_ATTEMPTS)) from None
                pause = retry_pause(error, attempt)
                if self.waited + pause > RETRY_WAIT_BUDGET_S:
                    raise GraphQLError("%s (a %d s pause would pass the run's %d s for retries)"
                                       % (error, pause, RETRY_WAIT_BUDGET_S)) from None
                print("retrying in %d s: %s" % (pause, error))
                self.waited += pause
                self.sleep(pause)

    def _send(self, query, variables):
        body = json.dumps({"query": query, "variables": variables}).encode()
        request = urllib.request.Request(
            API_URL,
            data=body,
            headers={
                "Authorization": "bearer " + self._token,
                "Content-Type": "application/json",
                "User-Agent": "onyourleft-sync-roadmap",
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                payload = json.load(response)
                headers = response.headers
        except urllib.error.HTTPError as error:
            raise http_failure(error, time.time()) from None
        except urllib.error.URLError as error:
            if isinstance(error.reason, ConnectionResetError):
                raise Retryable("GitHub API connection reset") from None
            raise GraphQLError("GitHub API unreachable: %s" % error.reason) from None
        except ConnectionResetError:  # a reset while the response is read
            raise Retryable("GitHub API connection reset") from None
        if payload.get("errors"):
            raise errors_failure(payload["errors"], headers, time.time())
        return payload["data"]

    def query(self, query, **variables):
        return self._post(query, variables)

    def budget_left(self):
        return self.mutations < MAX_MUTATIONS

    def mutate(self, description, query, **variables):
        """Prints the change; in a dry run that is all it does."""
        print(("would " if self.dry_run else "") + description)
        if self.dry_run:
            return None
        wait = MUTATION_INTERVAL_S - (self.clock() - self._last)
        while self._recent and self.clock() - self._recent[0] >= 3600:
            self._recent.popleft()
        if len(self._recent) >= HOURLY_WRITE_CAP:
            hour_wait = self._recent[0] + 3600 - self.clock()
            print("pausing %d s: %d writes in the last hour, GitHub allows 500" % (hour_wait, len(self._recent)))
            wait = max(wait, hour_wait)
        if wait > 0:
            self.sleep(wait)
        self.mutations += 1
        self._recent.append(self.clock())
        try:
            return self._post(query, variables)
        finally:
            self._last = self.clock()


ISSUE_FIELDS = """
  id number title state createdAt closedAt
  labels(first: 50) { nodes { name } }
  parent { number }
  subIssuesSummary { total completed percentCompleted }
"""

ISSUES_QUERY = (
    """
query($owner: String!, $name: String!, $after: String, $filter: IssueFilters) {
  repository(owner: $owner, name: $name) {
    issues(first: 100, after: $after, filterBy: $filter,
           orderBy: {field: CREATED_AT, direction: ASC}) {
      pageInfo { hasNextPage endCursor }
      nodes { %s }
    }
  }
}"""
    % ISSUE_FIELDS
)

SUB_ISSUES_QUERY = """
query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    issue(number: $number) {
      subIssues(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { number createdAt closedAt state }
      }
    }
  }
}"""

ONE_ISSUE_QUERY = (
    """
query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) { issue(number: $number) { %s } }
}"""
    % ISSUE_FIELDS
)

PROJECT_QUERY = """
query($org: String!, $number: Int!) {
  organization(login: $org) {
    projectV2(number: $number) {
      id
      fields(first: 50) {
        nodes {
          ... on ProjectV2FieldCommon { id name dataType }
          ... on ProjectV2SingleSelectField { options { id name color description } }
        }
      }
      statusUpdates(first: 100) { nodes { createdAt status } }
    }
  }
}"""

ITEMS_QUERY = """
query($org: String!, $number: Int!, $after: String) {
  organization(login: $org) {
    projectV2(number: $number) {
      items(first: 100, after: $after, archivedStates: [ARCHIVED, NOT_ARCHIVED]) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id isArchived
          content { ... on Issue { number repository { nameWithOwner } } }
          fieldValues(first: 30) {
            nodes {
              ... on ProjectV2ItemFieldSingleSelectValue {
                name field { ... on ProjectV2FieldCommon { name } } }
              ... on ProjectV2ItemFieldNumberValue {
                number field { ... on ProjectV2FieldCommon { name } } }
              ... on ProjectV2ItemFieldTextValue {
                text field { ... on ProjectV2FieldCommon { name } } }
              ... on ProjectV2ItemFieldDateValue {
                date field { ... on ProjectV2FieldCommon { name } } }
            }
          }
        }
      }
    }
  }
}"""

ADD_ITEM = """
mutation($project: ID!, $content: ID!) {
  addProjectV2ItemById(input: {projectId: $project, contentId: $content}) { item { id } }
}"""

SET_VALUE = """
mutation($project: ID!, $item: ID!, $field: ID!, $value: ProjectV2FieldValue!) {
  updateProjectV2ItemFieldValue(input: {projectId: $project, itemId: $item,
                                        fieldId: $field, value: $value}) { projectV2Item { id } }
}"""

CLEAR_VALUE = """
mutation($project: ID!, $item: ID!, $field: ID!) {
  clearProjectV2ItemFieldValue(input: {projectId: $project, itemId: $item, fieldId: $field}) {
    projectV2Item { id } }
}"""

CREATE_FIELD = """
mutation($project: ID!, $name: String!, $options: [ProjectV2SingleSelectFieldOptionInput!]) {
  createProjectV2Field(input: {projectId: $project, dataType: SINGLE_SELECT, name: $name,
                               singleSelectOptions: $options}) {
    projectV2Field { ... on ProjectV2SingleSelectField { id name options { id name color description } } }
  }
}"""

CREATE_DATE_FIELD = """
mutation($project: ID!, $name: String!) {
  createProjectV2Field(input: {projectId: $project, dataType: DATE, name: $name}) {
    projectV2Field { ... on ProjectV2Field { id name } }
  }
}"""

UPDATE_FIELD = """
mutation($field: ID!, $options: [ProjectV2SingleSelectFieldOptionInput!]) {
  updateProjectV2Field(input: {fieldId: $field, singleSelectOptions: $options}) {
    projectV2Field { ... on ProjectV2SingleSelectField { id name options { id name color description } } }
  }
}"""

STATUS_UPDATE = """
mutation($project: ID!, $status: ProjectV2StatusUpdateStatus!, $body: String!, $start: Date!) {
  createProjectV2StatusUpdate(input: {projectId: $project, status: $status, body: $body,
                                      startDate: $start}) { statusUpdate { id } }
}"""

# Not sent again after a 5xx or a reset (#4169): the create may have gone
# through, and a second one is a second field or status update. Every other
# write is safe to repeat: an add returns the same item, a field write sets a
# value.
NOT_RESENT = (CREATE_FIELD, CREATE_DATE_FIELD, STATUS_UPDATE)


def _issue_from_node(node):
    return {
        "id": node["id"],
        "number": node["number"],
        "title": node["title"],
        "state": node["state"],
        "createdAt": node.get("createdAt"),
        "closedAt": node.get("closedAt"),
        "labels": [label["name"] for label in node["labels"]["nodes"]],
        "parent": (node.get("parent") or {}).get("number"),
        "summary": node.get("subIssuesSummary"),
    }


def read_issues(client, now):
    """Open issues, issues closed in the window, and every closed epic."""
    since = (now - dt.timedelta(days=CLOSED_WINDOW_DAYS)).strftime("%Y-%m-%dT%H:%M:%SZ")
    # A close updates the issue, so `since` on updatedAt catches every close in
    # the window; in_read_window then drops the ones only edited in it.
    filters = (
        {"states": ["OPEN"]},
        {"states": ["CLOSED"], "since": since},
        {"states": ["CLOSED"], "labels": ["epic"]},
    )
    issues = {}
    for filter_ in filters:
        after = None
        while True:
            data = client.query(ISSUES_QUERY, owner=REPO_OWNER, name=REPO_NAME, after=after, filter=filter_)
            page = data["repository"]["issues"]
            for node in page["nodes"]:
                issue = _issue_from_node(node)
                if in_read_window(issue, now):
                    issues[issue["number"]] = issue
            if not page["pageInfo"]["hasNextPage"]:
                break
            after = page["pageInfo"]["endCursor"]
    return issues


def read_sub_issues(client, issues):
    """Puts each epic's sub-issues (createdAt, closedAt, state) on it as "subs".

    One query per epic, paged by 100: the epics are a few dozen, and reading
    sub-issues for every issue in the main query would cost far more points.
    """
    for epic in issues.values():
        if not is_epic(epic):
            continue
        subs = []
        after = None
        while True:
            data = client.query(SUB_ISSUES_QUERY, owner=REPO_OWNER, name=REPO_NAME, number=epic["number"], after=after)
            page = data["repository"]["issue"]["subIssues"]
            subs.extend(page["nodes"])
            if not page["pageInfo"]["hasNextPage"]:
                break
            after = page["pageInfo"]["endCursor"]
        epic["subs"] = subs


def read_ancestors(client, issues):
    """Ancestors outside the read set, kept apart: they decide Tier, nothing else."""
    ancestors = {}
    pending = {i["parent"] for i in issues.values() if i["parent"] is not None}
    while pending:
        number = pending.pop()
        if number in issues or number in ancestors:
            continue
        node = client.query(ONE_ISSUE_QUERY, owner=REPO_OWNER, name=REPO_NAME, number=number)
        node = node["repository"]["issue"]
        if node is None:
            continue
        ancestor = _issue_from_node(node)
        ancestors[number] = ancestor
        if ancestor["parent"] is not None:
            pending.add(ancestor["parent"])
    return ancestors


def read_items(client, org, number):
    """number -> {"id", "archived", "values": {field name: value}} for this repo's issues."""
    items = {}
    after = None
    repo = "%s/%s" % (REPO_OWNER, REPO_NAME)
    while True:
        data = client.query(ITEMS_QUERY, org=org, number=number, after=after)
        page = data["organization"]["projectV2"]["items"]
        for node in page["nodes"]:
            content = node.get("content") or {}
            if "number" not in content or content["repository"]["nameWithOwner"] != repo:
                continue
            values = {}
            for value in node["fieldValues"]["nodes"]:
                field = (value.get("field") or {}).get("name")
                if field is None:
                    continue
                for key in ("name", "number", "text", "date"):
                    if key in value:
                        values[field] = value[key]
            items[content["number"]] = {"id": node["id"], "archived": node["isArchived"], "values": values}
        if not page["pageInfo"]["hasNextPage"]:
            break
        after = page["pageInfo"]["endCursor"]
    return items


def _option_inputs(options):
    return [
        {"id": o["id"], "name": o["name"], "color": o.get("color") or "GRAY", "description": o.get("description") or ""}
        for o in options
    ]


def ensure_area_options(client, project_id, fields, issues):
    """Creates the Area field, or adds the options an `area:` label needs.

    Existing options are sent back WITH their ids: updateProjectV2Field replaces
    the whole option list, and an option sent without its id is a new option,
    which would empty every item that held the old one.
    """
    field = fields.get(AREA)
    have = [o["name"] for o in field["options"]] if field else []
    missing = missing_area_options(issues, have)
    if not missing or not client.budget_left():
        return
    new = [{"name": name, "color": "GRAY", "description": ""} for name in missing]
    if field is None:
        data = client.mutate("create field Area with options " + ", ".join(missing), CREATE_FIELD,
                             project=project_id, name=AREA, options=new)
        result = data and data["createProjectV2Field"]["projectV2Field"]
    else:
        data = client.mutate("add Area options " + ", ".join(missing), UPDATE_FIELD,
                             field=field["id"], options=_option_inputs(field["options"]) + new)
        result = data and data["updateProjectV2Field"]["projectV2Field"]
    if result:
        fields[AREA] = {"id": result["id"], "dataType": "SINGLE_SELECT", "options": result["options"]}
    elif client.dry_run:
        # So a dry run can show the values it would then set.
        fields[AREA] = {"id": None, "dataType": "SINGLE_SELECT",
                        "options": [{"id": None, "name": n} for n in have + missing]}


def ensure_date_fields(client, project_id, fields):
    """Creates Start and Target as DATE fields when the board has none by that name.

    A field of that name with another type is left alone and not written:
    the script never changes a field's type.
    """
    for name in DATE_FIELDS:
        field = fields.get(name)
        if field is not None:
            if field.get("dataType") != "DATE":
                print("skip %s: the board's field of that name is %s, not DATE" % (name, field.get("dataType")))
                del fields[name]
            continue
        if not client.budget_left():
            return
        data = client.mutate("create date field " + name, CREATE_DATE_FIELD, project=project_id, name=name)
        if data:
            fields[name] = {"id": data["createProjectV2Field"]["projectV2Field"]["id"], "dataType": "DATE"}
        elif client.dry_run:
            fields[name] = {"id": None, "dataType": "DATE"}


def write_field(client, project_id, item_id, fields, number, field_name, value):
    field = fields[field_name]
    label = "#%d %s -> %s" % (number, field_name, "(clear)" if value is None else value)
    if value is None:
        client.mutate("set " + label, CLEAR_VALUE, project=project_id, item=item_id, field=field["id"])
        return
    if field_name in NUMBER_FIELDS:
        encoded = {"number": float(value)}
    elif field_name in TEXT_FIELDS:
        encoded = {"text": value}
    elif field_name in DATE_FIELDS:
        encoded = {"date": value}
    else:
        option = next((o for o in field["options"] if o["name"] == value), None)
        if option is None:
            print("skip #%d %s: no option named %r on the board" % (number, field_name, value))
            return
        encoded = {"singleSelectOptionId": option["id"]}
    client.mutate("set " + label, SET_VALUE, project=project_id, item=item_id, field=field["id"], value=encoded)


def maybe_post_status_update(client, project_id, updates, issues, now):
    latest = max(updates, key=lambda u: u["createdAt"], default=None)
    if not status_update_due(latest and latest["createdAt"], now):
        print("status update: skipped, one was posted %s" % latest["createdAt"])
        return
    if not client.budget_left():
        print("status update: skipped, the run's write budget is spent")
        return
    status = status_update_status(latest and latest["status"])
    body = status_update_body(list(issues.values()), now)
    client.mutate("post status update (%s):\n%s" % (status, body), STATUS_UPDATE,
                  project=project_id, status=status, body=body, start=now.date().isoformat())


def sync(client, org, project_number, status_update, now):
    project = client.query(PROJECT_QUERY, org=org, number=project_number)["organization"]["projectV2"]
    if project is None:
        raise GraphQLError("project %s/%d not found, or the token cannot see it" % (org, project_number))
    project_id = project["id"]
    fields = {f["name"]: f for f in project["fields"]["nodes"] if f.get("name")}
    for name in (TIER, KIND, PROGRESS, SUBS_DONE):
        if name not in fields:
            raise GraphQLError("the board has no field named %r (docs/roadmap-board.md)" % name)

    issues = read_issues(client, now)
    read_sub_issues(client, issues)
    lookup = dict(read_ancestors(client, issues))
    lookup.update(issues)
    sub_date_map = {}
    for epic in issues.values():
        if is_epic(epic):
            sub_date_map.update(sub_dates(epic, lookup, now))
    items = read_items(client, org, project_number)
    ensure_area_options(client, project_id, fields, issues.values())
    ensure_date_fields(client, project_id, fields)

    counts = {"added": 0, "changed": 0, "unchanged": 0, "skipped": 0}
    planned = []  # (number, field or ADD, value)
    for number in sorted(issues):
        issue = issues[number]
        item = items.get(number)
        if item is not None and item["archived"]:
            counts["skipped"] += 1
            continue
        if item is None:
            if not should_add(issue):
                continue
            planned.append((number, ADD, issue["id"]))
        changes = [
            (f, v)
            for f, v in field_changes(desired_fields(issue, lookup, now, sub_date_map),
                                      item["values"] if item else {})
            if f in fields
        ]
        if not changes:
            counts["unchanged"] += 1
        planned.extend((number, f, v) for f, v in changes)

    item_ids = {n: item["id"] for n, item in items.items()}
    changed, written, deferred, started = set(), set(), [], time.monotonic()
    for number, field_name, value in in_priority_order(planned):
        # Every add comes before every field write, so an issue whose add is
        # deferred has its field writes deferred with it.
        if not client.budget_left():
            deferred.append(number)
            continue
        if field_name is ADD:
            data = client.mutate("add #%d %s" % (number, issues[number]["title"]), ADD_ITEM,
                                 project=project_id, content=value)
            item_ids[number] = data and data["addProjectV2ItemById"]["item"]["id"]
            counts["added"] += 1
        else:
            write_field(client, project_id, item_ids[number], fields, number, field_name, value)
            changed.add(number)
        written.add(number)
    counts["changed"] = len(changed)
    # Nothing at all written this run, for want of budget.
    counts["skipped"] += len(set(deferred) - written)

    # On the board but outside the read window: left exactly as they are.
    counts["skipped"] += sum(1 for n in items if n not in issues)

    if status_update:
        maybe_post_status_update(client, project_id, project["statusUpdates"]["nodes"], lookup, now)

    if deferred:
        print("write budget of %d reached: %d writes on %d issues continue on the next run"
              % (MAX_MUTATIONS, len(deferred), len(set(deferred))))
    if client.mutations:
        print("writes: %d in %.1f min" % (client.mutations, (time.monotonic() - started) / 60))
    print(gaps_line(list(lookup.values())))
    print(summary_line(counts) + (" (dry run)" if client.dry_run else ""))


def main(argv=None):
    parser = argparse.ArgumentParser(description="Sync the GitHub Projects roadmap board (#1348).")
    parser.add_argument("--org", required=True)
    parser.add_argument("--project", type=int, required=True)
    parser.add_argument("--dry-run", action="store_true", help="print the planned changes, write nothing")
    parser.add_argument("--status-update", action="store_true",
                        help="post a weekly status update unless one is under 6 days old")
    args = parser.parse_args(argv)
    token = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN")
    if not token:
        print("sync-roadmap: set GH_TOKEN or GITHUB_TOKEN", file=sys.stderr)
        return 2
    client = Client(token, args.dry_run)
    try:
        sync(client, args.org, args.project, args.status_update, dt.datetime.now(dt.timezone.utc))
    except Exception as error:  # every failure says why (#4162), not a GraphQL error alone
        print(failure_line(error, client.mutations, token), file=sys.stderr)
        return 1
    return 0


def failure_line(error, writes, token):
    """The one line a failed run ends with: its class and message, never the token.

    The token is only ever in a request header, but an exception raised while
    building one (a token with a stray newline) can quote that header, so it is
    taken out of the message whatever raised it.
    """
    message = str(error)
    for secret in {token, token.strip()}:
        if secret:
            message = message.replace(secret, "[token]")
    return "sync-roadmap: failed with %d writes sent: %s: %s" % (writes, type(error).__name__, message)


if __name__ == "__main__":
    sys.exit(main())
