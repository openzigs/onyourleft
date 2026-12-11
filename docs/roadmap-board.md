# The roadmap board

**[On Your Left roadmap](https://github.com/orgs/openzigs/projects/1)** is an organisation project
(number 1), public and linked to this repository. It shows where the epics and issues stand without
anyone having to read an issue. **[#1201](https://github.com/openzigs/onyourleft/issues/1201) stays
the written plan; the board mirrors it.** Where the two disagree, #1201 and the issue's own labels
are right and the board is stale until the next run.

The board is kept up to date by [`scripts/sync-roadmap.py`](../scripts/sync-roadmap.py), run nightly
at 04:41 UTC by [`.github/workflows/roadmap.yml`](../.github/workflows/roadmap.yml)
([#1348](https://github.com/openzigs/onyourleft/issues/1348)). To run it yourself:

```bash
GH_TOKEN=... python3 -I scripts/sync-roadmap.py --org openzigs --project 1 --dry-run
```

`--dry-run` reads everything and prints each change it would make, then a summary line; without it
the changes are made. `--status-update` also posts the weekly status update (below). Its tests:
`python3 -I scripts/sync-roadmap.test.py`, which the required check runs.

## What it reads, adds and leaves alone

- **Reads** every issue in `openzigs/onyourleft` that is open, closed in the last 30 days, or a
  closed epic, with its labels, parent and sub-issue summary. Pull requests are never added.
- **Adds** every open issue and every epic (open or closed) that is not on the board. It never
  deletes and never archives, and it leaves an archived item and an item outside what it read
  exactly as they are.
- **Never touches Status.** GitHub's built-in workflows own it (item closed or pull request merged
  → Done).
- Runs twice, changes nothing the second time: values are written only where they differ, and
  adding an issue that is already on the board returns the item that is there (measured
  2026-10-14).
- **Writes in priority order, across the whole run** ([#4162](https://github.com/openzigs/onyourleft/issues/4162)):
  first every missing issue is added, then Tier, Kind, Area and Waiting for, then Progress % and
  Sub-issues done, then Start and Target last; the newest issue first within each. So a run that runs out of
  budget leaves old issues' dates for the next night, never a new issue off the board. Until
  #4162 it went issue by issue in number order, and from 2026-12-05 the budget ran out on the old
  issues' nightly re-dating every night: new issues were never added.
- At most 450 writes a run, about one a second (37 a minute, measured on run 48373039570), so a
  run is about 12 minutes, inside the job's 30-minute `timeout-minutes`. The limit is one hour of
  GitHub's secondary limit (500 content-creating requests an hour) and, as important, the App
  token's lifetime: it expires one hour after it is minted, so a run that paused for the hourly
  cap would write with a dead token. A backlog bigger than that (the first fill after the board
  was starved) takes a few nights, in the priority order above. Whatever is left carries on the
  next night, and the run says how many writes on how many issues that is.
- A run ends with `writes: N in M min` when it wrote anything, and a failed one with
  `sync-roadmap: failed with N writes sent: <exception class>: <message>` as its last line (the
  workflow runs Python unbuffered for that). The token is never in it.
- **A failure that passes is sent again** ([#4169](https://github.com/openzigs/onyourleft/issues/4169)):
  HTTP 502, 503 or 504, or a connection reset, after 5, 10 and 20 s; GitHub's secondary rate
  limit (HTTP 403, or a 200 whose error says so) after its `retry-after`, else after
  `x-ratelimit-reset` when `x-ratelimit-remaining` is 0, else after 1, 2 and 4 minutes. A request
  is sent at most 4 times, and a run pauses for retries 10 minutes at most in all, so 12 minutes of
  writes and the pauses stay inside the 30-minute timeout and the token's hour; past either, the
  run fails as above, with `(gave up after 4 tries)` or the pause it would have needed. Each pause
  is printed as `retrying in N s: <message>`. An add and a field write are safe to send twice (an
  add returns the same item); creating a field or posting the status update is not sent again
  after a 5xx or a reset, which can follow a create that went through, only after a rate limit,
  which refuses the request. Until #4169 one 503 ended the night's run (run 48099140976).

## The fields

| Field | Type | Filled from |
|---|---|---|
| **Tier** | single select | the issue's own `priority:` label, else the nearest ancestor's (parent, its parent, …), else **Unranked**. `priority: now` → Now, `priority: next` → Next, `priority: later` → Later, `priority: high` → Device check (#733). Several on one issue: the first in that order |
| **Kind** | single select | `epic` label → Epic; title starting "Spike" → Spike; `bug` label → Bug; else Issue, in that order |
| **Area** | single select | the `area:` label's name (`area: racing` → racing). The script creates the field, and adds an option when a new `area:` label appears, sending the existing options back with their ids so no item loses its value. No label: cleared |
| **Waiting for** | single select | the `awaiting:` labels ([#4166](https://github.com/openzigs/onyourleft/issues/4166)): `awaiting: device check` → **Check it works**; `awaiting: owner` (and not the first) → **Your decision or action**; neither → cleared, on a closed issue the run still reads too. Made by hand, never by the script: a board without it is not written |
| **Progress %** | number | the issue's sub-issues, `percentCompleted`; cleared for an issue with none |
| **Sub-issues done** | text | the same, as "10 of 23"; cleared for an issue with none |
| **Start** | date | **epics and their direct sub-issues** ([#1391](https://github.com/openzigs/onyourleft/issues/1391)). An epic: the earliest `createdAt` of it and its sub-issues. A sub-issue: below. Created by the script when missing |
| **Target** | date | **epics and their direct sub-issues**: the projected end, below. Created by the script when missing; cleared when there is no recent progress |
| Status, Parent issue, Sub-issues progress | built in | GitHub, not the script |

The script never writes Start or Target on an issue that is neither an epic nor a direct sub-issue of
one, so a date set there by hand stays. A field named Start or Target that is not a date field is left alone and not written; the run
prints that it skipped it.

### Target, the projected end

Recomputed every night from the epic's direct sub-issues, so the bar moves as work closes:

- **Closed epic:** the date it closed.
- **Open epic with no open sub-issues** (none at all, or all closed): the end of this week.
- **Otherwise:** today + ⌈open sub-issues ÷ weekly pace⌉ weeks, where the weekly pace is the
  sub-issues closed in the last 28 days ÷ 4. If none closed in 28 days, the last 90 days' closes
  ÷ (90/7). A reopened sub-issue counts as open, not as a close.
- **No sub-issue closed in 90 days:** Target is **cleared**, so the epic has no bar, and the weekly
  status update lists it under **No recent progress**.
- Never more than 104 weeks (two years) ahead.
- **Rounded up to the Sunday** that ends its week ([#4162](https://github.com/openzigs/onyourleft/issues/4162)).
  An unchanged forecast is therefore the same date all week and moves once, on the Monday, so "the
  second run changes nothing" holds across days too. Before #4162 an open epic's Target was today +
  N weeks and every open epic and sub-issue was re-dated every night.

### The issues inside an epic

Each direct sub-issue of an epic is dated too, so the timeline shows when each will be done. An issue
with no epic is left undated.

- **Closed sub-issue:** Start = the day it was created, Target = the day it closed.
- **Open sub-issues**, ordered by own tier (Now, Next, Later) before an inherited one, then the tier
  it resolves to, then issue number: the k-th gets Target = today + ⌈k ÷ the epic's weekly pace⌉
  weeks (same pace, 104-week cap and Sunday rounding as above), and Start = Target − 7 days, or its creation day if
  that is later. The epic's Target is its last open sub-issue's, so the two always agree.
- **No pace:** the open sub-issues' Targets are cleared (Start is the creation day).
- A sub-issue that is itself an epic is dated as an epic.

### The one manual step: the Roadmap view's dates

View settings have no API, so the owner sets this once in the web UI: open the **Roadmap** view,
choose **Date fields**, and pick **Start** for the start and **Target** for the target. Until the
script has created the two fields (its first run after #1391), they are not in that list.

Then make the second timeline, **Roadmap — issues**: a Roadmap layout with **no `label:epic`
filter**, **grouped by Parent issue**, filtered `is:open` plus the issues closed in the last 14 days,
and with the same date fields (**Date fields → Start / Target**). Its bars are the issues inside each
epic.

## An issue moves to Now when a pull request starts work on it

[#4175](https://github.com/openzigs/onyourleft/issues/4175). When a pull request is opened, reopened
or marked ready for review, [`.github/workflows/pr-moves-issue-to-now.yml`](../.github/workflows/pr-moves-issue-to-now.yml)
runs [`scripts/pr-moves-issue-to-now.py`](../scripts/pr-moves-issue-to-now.py). Every open issue the
pull request names gets `priority: now` in place of its `priority: next` or `priority: later`, so
the **Now** view shows what is being built:

- **What names an issue:** `Close`/`Closes`/`Closed`, `Fix`/`Fixes`/`Fixed`,
  `Resolve`/`Resolves`/`Resolved` or `Ref`/`Refs` followed by `#N` in the body, or `[Issue #N]` in
  the title or a commit's subject line. `Refs #N` counts: to mention an issue a pull request is not
  working on, write it without a keyword ("see #N").
- **Left alone:** an epic, a closed issue, a number that is a pull request, and an issue that
  already has `priority: now` (nothing is written). `priority: high` (the device-check list, #733)
  stays beside `priority: now`; Now outranks it, so the Tier is Now.
- **Not undone:** a pull request closed without merging leaves the issue in Now; the owner or a
  later run relabels it. A merged one closes the issue, which leaves the view as before.
- **The Tier follows the label** at the nightly sync above: the workflow writes labels only, with the
  default `GITHUB_TOKEN` (`issues: write`, nothing else), and never the board.
- A fork's pull request has a read-only token, so it is skipped with a notice and its checks stay
  green. The workflow is not a required check; its tests (`python3 -I
  scripts/pr-moves-issue-to-now.test.py`) run in the required check.

## The weekly status update

With `--status-update` (the workflow always passes it), the script posts a project status update
unless one was posted in the last 6 days, so in practice once a week. It lists what closed in the
last 7 days and what is `priority: now`, written from the issues alone. Its status is the latest
update's, so an owner who set At risk keeps it; with no earlier update it is On track.
It also lists the open issues with no `area:` label, the Unranked ones and the open epics with no
recent progress (no Target, above), when there are any, and every run prints how many label gaps
there are; [`docs/agents/filing-issues.md`](agents/filing-issues.md)
says what an issue should carry.

## The views, set in the web UI

Views are made by hand in the web UI, not by the script. They were rebuilt on the owner's say-so on
2026-12-10 so the board answers one question per view. Tier, not Status, says where an item stands,
so Status is hidden in most views. In tab order:

- **Now**: table filtered `label:"priority: now" is:open`, grouped by Parent issue; Title, Area and
  Linked pull requests.
- **Waiting on you**: table filtered `is:open label:"awaiting: owner","awaiting: device check"`,
  grouped by **Waiting for** (Check it works, Your decision or action); Title, Parent issue and
  Area. Replaces **Device checks** (which filtered the old `priority: high`).
- **Epics**: table filtered `is:open label:epic`, sorted by Tier; Title, Tier, Area, Sub-issues
  progress and Target. With the hierarchy shown, an epic inside another opens under its arrow.
- **Backlog**: table filtered `is:open -label:epic -tier:Now`, grouped by Tier, with an Area slice
  panel; Title, Linked pull requests, Parent issue and Area. Replaces **By tier**.
- **Roadmap**: roadmap layout filtered `label:epic`, grouped by Tier and sorted by Progress %; its
  bars are the epics' Start and Target, once the date fields are chosen as above.
- **Recently done**: table filtered `is:closed closed:>@today-14d`, grouped by Parent issue; Title,
  Parent issue, Tier and Kind.
- **Roadmap — issues**: roadmap layout filtered `is:open -label:epic has:parent-issue`, grouped by
  Parent issue, the same date fields; its bars are each epic's issues.

**Board** (grouped by Status) and the unfiltered **View 1** were deleted on 2026-12-10: Board
repeated By tier, and View 1 listed every item ever added, closed ones included. The project's own
README lists the same views.

### The Waiting for field

**Waiting for** is a single-select field added by hand on 2026-12-10 for the Waiting on you view,
which is grouped by it. Since [#4166](https://github.com/openzigs/onyourleft/issues/4166) the
nightly sync writes it from the labels (the fields table above) and clears it when neither
`awaiting:` label is on the issue, so it follows a label change by the next run. Its two options,
**Check it works** and **Your decision or action**, must keep those names: the script writes an
option by name and skips, saying so, a value the field has no option for.

## The App behind the token, set up once

`GITHUB_TOKEN` cannot write an organisation's project, so the workflow mints a token from a GitHub
App with `actions/create-github-app-token`. The App, `openzigs-roadmap-sync`, was made on
2026-10-14:

- owned by `openzigs`; permissions **Organization → Projects: read and write**, **Repository →
  Issues: read** and **Metadata: read**; no webhook; installed on `onyourleft` only;
- its client id is the variable `ROADMAP_APP_CLIENT_ID` and its private key the secret
  `ROADMAP_APP_PRIVATE_KEY`, both in the Environment **`roadmap`**, whose deployments are limited
  to `main`.

The board must stay **public**: an App's token cannot see the items of a private project. And the
App's project write applies to every project in the organisation, which is why its workflow runs
only on a schedule or by hand, never on a pull request. While `ROADMAP_APP_CLIENT_ID` is unset the
workflow skips, green, with a notice.
