#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# An issue moves to Now when a pull request starts work on it -- #4175.
#
# Run by .github/workflows/pr-moves-issue-to-now.yml on a pull request being
# opened, reopened or marked ready for review. Every open issue the pull request
# names gets `priority: now` in place of its `priority: next` or
# `priority: later`, unless it is an epic. The nightly board sync
# (scripts/sync-roadmap.py) then sets its Tier to Now.
#
# Run by hand: GH_TOKEN=... python3 -I scripts/pr-moves-issue-to-now.py --event event.json --dry-run
#
# What names an issue:
#   - a keyword in the body: Close(s/d), Fix(es/ed), Resolve(s/d) or Ref(s), then
#     `#N` (an optional colon after the keyword);
#   - `[Issue #N]` in the title or in a commit's subject line.
#
# The pull request's title, body and commits are untrusted text. They are read
# from the event payload file and the REST API, never from the workflow's
# `${{ }}`, and they are only matched against two regular expressions: nothing
# in them is run, and only the issue numbers they hold are used.
#
# `priority: high` is left in place: it is the owner's "take soon" list (#733),
# not a roadmap tier, and Now already outranks it on the board.
#
# A fork's pull request gets a read-only token, so it is skipped with a notice;
# so is a write the token is refused (a Dependabot pull request's token is
# read-only too). Neither fails the check.
#
# The token comes from GH_TOKEN or GITHUB_TOKEN. It is put in one request header
# and nowhere else. Standard library only -- nothing to install.
#
# Everything that decides is a pure function above the `--- I/O ---` line,
# tested by scripts/pr-moves-issue-to-now.test.py.

import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

NOW = "priority: now"
# The labels whose description is "Owner roadmap tier", other than Now.
REPLACED = ("priority: next", "priority: later")
EPIC = "epic"
# One page of a pull request's commits. A pull request of more than 100 commits
# still has its title and body read.
COMMITS_PER_PAGE = 100
# The most issues one pull request may move. The most any of 300 recent pull
# requests named was 15; a body of thousands of references would otherwise cost
# thousands of writes against the repository's shared token budget.
MAX_ISSUES = 25

_BODY_REF = re.compile(r"\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs?):?[ \t]+#([0-9]{1,7})\b", re.IGNORECASE)
_TAG_REF = re.compile(r"\[Issue #([0-9]{1,7})\]", re.IGNORECASE)


# --- Decisions (pure) ---------------------------------------------------------


def referenced_numbers(title, body, subjects, own_number):
    """The issue numbers a pull request names, ascending, never its own."""
    found = set(int(n) for n in _BODY_REF.findall(body or ""))
    for text in [title or ""] + list(subjects):
        found.update(int(n) for n in _TAG_REF.findall(text))
    found.discard(own_number)
    return sorted(found)


def commit_subject(message):
    return (message or "").split("\n", 1)[0]


def decide(issue):
    """(skip reason or None, labels to remove) for one issue from the REST API."""
    if "pull_request" in issue:
        return "a pull request, not an issue", ()
    if issue.get("state") != "open":
        return "closed", ()
    names = [label["name"] for label in issue.get("labels", [])]
    if EPIC in names:
        return "an epic", ()
    if NOW in names:
        return "already %s" % NOW, ()
    return None, tuple(name for name in names if name in REPLACED)


def is_fork(event):
    pr = event["pull_request"]
    head = (pr.get("head") or {}).get("repo") or {}
    return head.get("full_name") != event["repository"]["full_name"]


# --- I/O ----------------------------------------------------------------------


class Refused(Exception):
    """The token may not make this write."""


def run(event, api, out, dry_run=False):
    """Apply the rule to the pull request in `event`. Returns the exit code.

    `api(method, path, payload)` returns the decoded JSON, or None for a 404;
    it raises Refused on a 403 and any other error for the rest.
    """
    pr = event["pull_request"]
    repo = event["repository"]["full_name"]
    if is_fork(event):
        print("::notice title=Roadmap: issue to Now skipped::a fork's pull request has a read-only token", file=out)
        return 0

    number = pr["number"]
    subjects = []
    try:
        commits = api("GET", "/repos/%s/pulls/%d/commits?per_page=%d" % (repo, number, COMMITS_PER_PAGE), None)
        subjects = [commit_subject(c["commit"]["message"]) for c in commits or []]
    except Refused:
        print("::warning title=Roadmap: commits not read::the token may not list this pull request's commits;"
              " reading its title and body only", file=out)

    numbers = referenced_numbers(pr.get("title"), pr.get("body"), subjects, number)
    if not numbers:
        print("no issue named", file=out)
        return 0
    if len(numbers) > MAX_ISSUES:
        print("::warning title=Roadmap: too many issues::this pull request names %d issues; moving the first %d"
              % (len(numbers), MAX_ISSUES), file=out)
        numbers = numbers[:MAX_ISSUES]

    for n in numbers:
        issue = api("GET", "/repos/%s/issues/%d" % (repo, n), None)
        if issue is None:
            print("#%d: left alone, not found" % n, file=out)
            continue
        reason, remove = decide(issue)
        if reason is not None:
            print("#%d: left alone, %s" % (n, reason), file=out)
            continue
        print("#%d: %s%s" % (n, NOW, "".join(" in place of %s" % name for name in remove)), file=out)
        if dry_run:
            continue
        try:
            # Add first, so that a run stopped half-way leaves the issue in Now
            # beside its old tier (Now wins), never with no tier at all.
            api("POST", "/repos/%s/issues/%d/labels" % (repo, n), {"labels": [NOW]})
            for name in remove:
                api("DELETE", "/repos/%s/issues/%d/labels/%s" % (repo, n, urllib.parse.quote(name, safe="")), None)
        except Refused:
            print("::notice title=Roadmap: issue to Now skipped::the token may not write labels on this"
                  " pull request's run", file=out)
            return 0
    return 0


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """Refuse every redirect: a moved issue is an error, and the token never goes to a second URL."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def github_api(token, base="https://api.github.com"):
    opener = urllib.request.build_opener(_NoRedirect)

    def call(method, path, payload):
        data = None if payload is None else json.dumps(payload).encode("utf-8")
        request = urllib.request.Request(base + path, data=data, method=method)
        request.add_header("Authorization", "Bearer " + token)
        request.add_header("Accept", "application/vnd.github+json")
        request.add_header("X-GitHub-Api-Version", "2022-11-28")
        if data is not None:
            request.add_header("Content-Type", "application/json")
        try:
            with opener.open(request, timeout=30) as response:
                body = response.read()
        except urllib.error.HTTPError as error:
            if error.code == 404:
                return None
            if error.code == 403:
                raise Refused() from None
            raise RuntimeError("%s %s: HTTP %d" % (method, path.split("?", 1)[0], error.code)) from None
        return json.loads(body) if body else None

    return call


def main(argv):
    parser = argparse.ArgumentParser(description="Move the issues a pull request names to priority: now (#4175)")
    parser.add_argument("--event", default=os.environ.get("GITHUB_EVENT_PATH"),
                        help="the pull_request event payload (default: $GITHUB_EVENT_PATH)")
    parser.add_argument("--dry-run", action="store_true", help="print what would change and write nothing")
    args = parser.parse_args(argv)
    token = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN")
    if not args.event or not token:
        print("need an event payload (--event or GITHUB_EVENT_PATH) and GH_TOKEN or GITHUB_TOKEN", file=sys.stderr)
        return 2
    with open(args.event, encoding="utf-8") as handle:
        event = json.load(handle)
    return run(event, github_api(token), sys.stdout, dry_run=args.dry_run)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
