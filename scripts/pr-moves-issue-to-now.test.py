#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for scripts/pr-moves-issue-to-now.py (#4175): the parsing, the decision,
# one run against an in-memory GitHub whose labels are read back the way the
# board sync reads them, and the workflow file's own guarantees.
#
# Run: python3 -I scripts/pr-moves-issue-to-now.test.py
# CI runs it from scripts/check-repo-rules.test.sh, inside the required check.

import importlib.util
import io
import os
import re
import unittest
import urllib.parse

_HERE = os.path.dirname(os.path.abspath(__file__))
_ROOT = os.path.dirname(_HERE)


def _load(name, filename):
    spec = importlib.util.spec_from_file_location(name, os.path.join(_HERE, filename))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


mv = _load("pr_moves_issue_to_now", "pr-moves-issue-to-now.py")
# The board's reader: Tier comes from the labels through this function.
sr = _load("sync_roadmap", "sync-roadmap.py")

WORKFLOW = os.path.join(_ROOT, ".github", "workflows", "pr-moves-issue-to-now.yml")
REPO = "openzigs/onyourleft"


class References(unittest.TestCase):
    def refs(self, title="", body="", subjects=(), own=1000):
        return mv.referenced_numbers(title, body, subjects, own)

    def test_each_body_keyword(self):
        for word in ("Resolve", "Resolves", "Resolved", "Close", "Closes", "Closed", "Fix", "Fixes", "Fixed",
                     "Ref", "Refs", "closes", "REFS"):
            self.assertEqual(self.refs(body="%s #42" % word), [42], word)

    def test_keyword_with_a_colon(self):
        self.assertEqual(self.refs(body="Closes: #42"), [42])

    def test_issue_tag_in_title_and_in_a_commit_subject(self):
        self.assertEqual(self.refs(title="feat: [Issue #7] a thing"), [7])
        self.assertEqual(self.refs(subjects=["fix: [Issue #8] another"]), [8])

    def test_only_a_commit_subject_counts_not_its_body(self):
        self.assertEqual(mv.commit_subject("fix: x\n\n[Issue #9] in the body"), "fix: x")

    def test_several_sorted_and_deduplicated(self):
        body = "Closes #30\nRefs #4\nFixes #30"
        self.assertEqual(self.refs(title="[Issue #12] x", body=body, subjects=["[Issue #4] y"]), [4, 12, 30])

    def test_prose_and_bare_numbers_are_not_references(self):
        self.assertEqual(self.refs(body="see #5; the fix for #6 is #7; prefixes #8; closes#9"), [])

    def test_the_tag_form_in_the_body_and_a_keyword_in_the_title_are_not_read(self):
        self.assertEqual(self.refs(title="Closes #5", body="[Issue #6]"), [])

    def test_the_pull_request_itself_is_dropped(self):
        self.assertEqual(self.refs(body="Refs #1000 and Closes #3"), [3])

    def test_no_body(self):
        self.assertEqual(mv.referenced_numbers(None, None, [], 1), [])

    def test_a_number_is_ascii_and_at_most_seven_digits(self):
        self.assertEqual(self.refs(body="Closes #1234567"), [1234567])
        self.assertEqual(self.refs(body="Closes #12345678 Fixes #" + "9" * 5000), [])
        self.assertEqual(self.refs(body="Closes #\u0663"), [])  # an Arabic-Indic three


def rest_issue(number, labels=(), state="open", is_pr=False):
    issue = {"number": number, "state": state, "labels": [{"name": name} for name in labels]}
    if is_pr:
        issue["pull_request"] = {"url": "x"}
    return issue


class Decide(unittest.TestCase):
    def test_moves_and_names_the_tier_labels_it_replaces(self):
        self.assertEqual(mv.decide(rest_issue(1, ["bug", "priority: next"])), (None, ("priority: next",)))
        self.assertEqual(mv.decide(rest_issue(1, ["priority: later"])), (None, ("priority: later",)))
        self.assertEqual(mv.decide(rest_issue(1, ["bug"])), (None, ()))

    def test_priority_high_is_kept(self):
        self.assertEqual(mv.decide(rest_issue(1, ["priority: high", "priority: next"])),
                         (None, ("priority: next",)))

    def test_left_alone(self):
        self.assertEqual(mv.decide(rest_issue(1, ["epic", "priority: next"]))[0], "an epic")
        self.assertEqual(mv.decide(rest_issue(1, ["priority: next"], state="closed"))[0], "closed")
        self.assertEqual(mv.decide(rest_issue(1, is_pr=True))[0], "a pull request, not an issue")
        self.assertEqual(mv.decide(rest_issue(1, ["priority: now", "priority: next"]))[0], "already priority: now")


class FakeGitHub:
    """Issues and one pull request's commits, in memory; records every write."""

    def __init__(self, issues, commits=(), refuse_commits=False, refuse_writes=False):
        self.issues = {i["number"]: i for i in issues}
        self.commits = [{"commit": {"message": m}} for m in commits]
        self.refuse_commits = refuse_commits
        self.refuse_writes = refuse_writes
        self.writes = []

    def labels(self, number):
        return [label["name"] for label in self.issues[number]["labels"]]

    def __call__(self, method, path, payload):
        parts = path.split("?", 1)[0].split("/")
        self.assert_repo(parts)
        if method == "GET" and parts[4] == "pulls":
            if self.refuse_commits:
                raise mv.Refused()
            return self.commits
        number = int(parts[5])
        if method == "GET":
            return self.issues.get(number)
        if self.refuse_writes:
            raise mv.Refused()
        self.writes.append((method, path, payload))
        issue = self.issues[number]
        if method == "POST":
            for name in payload["labels"]:
                if name not in self.labels(number):
                    issue["labels"].append({"name": name})
        elif method == "DELETE":
            name = urllib.parse.unquote(parts[7])
            issue["labels"] = [label for label in issue["labels"] if label["name"] != name]
        return None

    @staticmethod
    def assert_repo(parts):
        if "/".join(parts[2:4]) != REPO:
            raise AssertionError("wrong repository: %r" % parts)


def event(title="", body="", number=1000, head_repo=REPO):
    return {
        "pull_request": {"number": number, "title": title, "body": body,
                         "head": {"repo": None if head_repo is None else {"full_name": head_repo}}},
        "repository": {"full_name": REPO},
    }


def tier(github, number):
    return sr.own_tier(github.labels(number))


class Run(unittest.TestCase):
    def go(self, github, ev, dry_run=False):
        out = io.StringIO()
        code = mv.run(ev, github, out, dry_run=dry_run)
        return code, out.getvalue()

    def test_every_form_moves_its_issue_and_the_board_reads_now(self):
        github = FakeGitHub(
            [rest_issue(1, ["priority: next", "area: racing"]), rest_issue(2, ["priority: later"]),
             rest_issue(3), rest_issue(4, ["priority: next"])],
            commits=["feat: [Issue #3] the third\n\nbody", "chore: tidy"],
        )
        code, _ = self.go(github, event(title="feat: [Issue #4] x", body="Closes #1\n\nRefs #2"))
        self.assertEqual(code, 0)
        for number in (1, 2, 3, 4):
            self.assertEqual(tier(github, number), "Now", number)
        self.assertEqual(sorted(github.labels(1)), ["area: racing", "priority: now"])
        self.assertEqual(github.labels(2), ["priority: now"])

    def test_at_most_max_issues_are_moved_with_a_warning(self):
        many = mv.MAX_ISSUES + 5
        github = FakeGitHub([rest_issue(n, ["priority: next"]) for n in range(1, many + 1)])
        code, out = self.go(github, event(body="\n".join("Refs #%d" % n for n in range(1, many + 1))))
        self.assertEqual(code, 0)
        self.assertIn("names %d issues; moving the first %d" % (many, mv.MAX_ISSUES), out)
        moved = [n for n in range(1, many + 1) if tier(github, n) == "Now"]
        self.assertEqual(moved, list(range(1, mv.MAX_ISSUES + 1)))

    def test_priority_high_survives_beside_now(self):
        github = FakeGitHub([rest_issue(1, ["priority: high", "priority: next"])])
        self.go(github, event(body="Fixes #1"))
        self.assertEqual(sorted(github.labels(1)), ["priority: high", "priority: now"])
        self.assertEqual(tier(github, 1), "Now")

    def test_left_alone_issues_get_no_write(self):
        github = FakeGitHub([
            rest_issue(1, ["epic", "priority: next"]),
            rest_issue(2, ["priority: next"], state="closed"),
            rest_issue(3, ["priority: later"], is_pr=True),
            rest_issue(4, ["priority: now", "area: racing"]),
        ])
        code, out = self.go(github, event(body="Closes #1\nCloses #2\nRefs #3\nResolves #4\nRefs #5"))
        self.assertEqual(code, 0)
        self.assertEqual(github.writes, [])
        self.assertEqual(github.labels(1), ["epic", "priority: next"])
        self.assertEqual(tier(github, 1), "Next")
        self.assertIn("#5: left alone, not found", out)

    def test_already_now_writes_nothing(self):
        github = FakeGitHub([rest_issue(4, ["priority: now"])])
        self.go(github, event(body="Closes #4"))
        self.assertEqual(github.writes, [])

    def test_now_is_added_before_the_old_tier_is_removed(self):
        github = FakeGitHub([rest_issue(1, ["priority: next"])])
        self.go(github, event(body="Closes #1"))
        self.assertEqual([w[0] for w in github.writes], ["POST", "DELETE"])
        self.assertTrue(github.writes[1][1].endswith("/labels/priority%3A%20next"))

    def test_a_fork_is_skipped_with_a_notice(self):
        for head in ("someone/onyourleft", None):
            github = FakeGitHub([rest_issue(1, ["priority: next"])])
            code, out = self.go(github, event(body="Closes #1", head_repo=head))
            self.assertEqual(code, 0)
            self.assertIn("::notice", out)
            self.assertEqual(github.labels(1), ["priority: next"])

    def test_a_refused_write_is_a_notice_not_a_failure(self):
        github = FakeGitHub([rest_issue(1, ["priority: next"])], refuse_writes=True)
        code, out = self.go(github, event(body="Closes #1"))
        self.assertEqual(code, 0)
        self.assertIn("::notice", out)

    def test_refused_commits_still_read_the_title_and_body(self):
        github = FakeGitHub([rest_issue(1, ["priority: next"])], refuse_commits=True)
        code, out = self.go(github, event(body="Closes #1"))
        self.assertEqual(code, 0)
        self.assertIn("::warning", out)
        self.assertEqual(tier(github, 1), "Now")

    def test_dry_run_writes_nothing(self):
        github = FakeGitHub([rest_issue(1, ["priority: next"])])
        _, out = self.go(github, event(body="Closes #1"), dry_run=True)
        self.assertEqual(github.writes, [])
        self.assertIn("#1: priority: now in place of priority: next", out)


class Redirects(unittest.TestCase):
    """A redirect is refused, never followed: the token stays on api.github.com and a moved issue is an error."""

    def serve(self, code):
        import http.server
        import threading

        seen = []

        class Handler(http.server.BaseHTTPRequestHandler):
            def handle_one(self):
                seen.append((self.command, self.path, self.headers.get("Authorization")))
                if self.path.startswith("/moved"):
                    self.send_response(code)
                    self.send_header("Location", "http://127.0.0.1:%d/elsewhere" % self.server.server_port)
                    self.send_header("Content-Length", "0")
                else:
                    self.send_response(200)
                    self.send_header("Content-Length", "2")
                self.end_headers()
                if not self.path.startswith("/moved"):
                    self.wfile.write(b"{}")

            do_GET = do_POST = do_DELETE = handle_one

            def log_message(self, *args):
                pass

        server = http.server.HTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)
        return server.server_port, seen

    def test_a_redirect_raises_and_the_token_goes_nowhere_else(self):
        for code in (301, 302, 307):
            port, seen = self.serve(code)
            api = mv.github_api("t0ken", base="http://127.0.0.1:%d" % port)
            for method in ("GET", "POST"):
                with self.assertRaises(Exception, msg="%d %s" % (code, method)):
                    api(method, "/moved", {"labels": ["x"]} if method == "POST" else None)
            self.assertEqual([path for _, path, _ in seen], ["/moved", "/moved"], code)


def run_blocks(lines):
    """Every line of a `run:` value in a workflow, inline or block scalar."""
    found = []
    inside = None
    for line in lines:
        if inside is not None:
            if not line.strip() or len(line) - len(line.lstrip(" ")) > inside:
                found.append(line)
                continue
            inside = None
        match = re.match(r"^( *)(?:- +)?run:(.*)$", line)
        if match:
            rest = match.group(2).strip()
            found.append(rest)
            if rest.startswith(("|", ">")):
                inside = line.index("run:")
    return found


class Workflow(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with open(WORKFLOW, encoding="utf-8") as handle:
            cls.text = handle.read()
        cls.lines = [line for line in cls.text.splitlines() if not line.lstrip().startswith("#")]
        cls.code = "\n".join(cls.lines)
        # Every line, comments included: GitHub expands ${{ }} inside a shell comment too.
        cls.all_lines = cls.text.splitlines()

    def test_run_blocks_are_found(self):
        self.assertEqual(run_blocks(["  - run: |", "      a", "", "      b", "    env:", "      X: 1"]),
                         ["|", "      a", "", "      b"])
        self.assertEqual(run_blocks(["      - run: echo ${{ x }}", "        name: y"]), ["echo ${{ x }}"])
        self.assertTrue(run_blocks(self.all_lines))
        self.assertEqual(run_blocks(["  - run: |", "      # ${{ x }}", "      a"]), ["|", "      # ${{ x }}", "      a"])

    def test_nothing_is_interpolated_into_a_run_line(self):
        for line in run_blocks(self.all_lines):
            self.assertNotIn("${{", line)

    def test_plain_pull_request_trigger_with_the_three_types(self):
        self.assertNotIn("pull_request_target", self.text)
        self.assertIn("on:\n  pull_request:\n    types: [opened, reopened, ready_for_review]\n\n", self.code)

    def test_issues_write_and_nothing_else(self):
        self.assertIn("\npermissions:\n  issues: write\n\njobs:", self.code)
        self.assertEqual(self.code.count("permissions:"), 1)

    def test_standard_runner_and_no_action(self):
        self.assertEqual(re.findall(r"runs-on:\s*(\S+)", self.code), ["ubuntu-latest"])
        self.assertNotIn("uses:", self.code)

    def test_not_the_required_check(self):
        self.assertNotIn("Repository rules", self.code)


if __name__ == "__main__":
    unittest.main()
