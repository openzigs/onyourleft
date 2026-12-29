# ADR 0121: Microsoft's Rocketbox people, and their movements, beside the realistic road

- **Status**: **Accepted, 2026-12-29**, by the maintainer, who answered yes to both questions at the
  end of the Decision. The maintainer had approved the source on
  [#5034](https://github.com/openzigs/onyourleft/issues/5034) on 2026-12-28, from a trial of three of
  its people in the game
- **Date**: 2026-12-28
- **Deciders**: **the maintainer**, for the source, the twelve people, their movements and the
  rider's body staying as it is, as the issue records them. The author read the library's licence,
  and wrote D-3 to D-6 to carry the ruling out
- **Issue**: [#5034](https://github.com/openzigs/onyourleft/issues/5034), under epic
  [#1533](https://github.com/openzigs/onyourleft/issues/1533). What people do when they are not
  walking is [#5035](https://github.com/openzigs/onyourleft/issues/5035), and the measurement on a
  tablet is [#5005](https://github.com/openzigs/onyourleft/issues/5005)
- **Number**: **0121**, the next free number in the three numbering records on 2026-12-28; no open
  pull request adds an ADR with that number
- **Supersedes, in part**:
  - [ADR 0049](0049-open-asset-sources-for-the-realistic-world.md) **D-10's In table**: D-1 below adds
    one row to it, after ADR 0085's and ADR 0099's. Nothing else in D-10 changes
  - ADR 0049 **D-9** and [ADR 0099](0099-model-sources-for-modern-buildings-trees-and-track-and-what-a-new-model-owes.md)
    **D-2**, that a downloaded asset is `CC0-1.0` or `CC-BY-4.0` and nothing else: for this one
    library it may be `MIT`
  - [ADR 0026](0026-realistic-game-world.md) **D-4**, whose row for MakeHuman is where a
    person in the realistic world comes from: people beside the road come from D-1's source instead.
    The rider and the scenery cyclists do not
  - The maintainer's ruling of 2026-10-24 that **no source of animation is used** (`docs/agents/game.md`,
    `src/game/people.ts`), for this one library (D-2)

  ADR 0049, ADR 0099 and ADR 0026 each gain one dated `## Amendments` pointer here, and no body is edited
  ([ADR 0013](0013-adr-amendments.md))

- **Leaves standing**: ADR 0026 D-3 (no rung mixes the two worlds), D-5 (a derived asset is
  reproducible) and D-6 (the budget); ADR 0049 D-2 (nothing AI-generated), D-10's **Out** table,
  Mixamo first in it, and D-11 (what an adoption owes); ADR 0022 D-5 (a row in `ASSETS.toml` before
  the file is committed)
- **Changes no gate**: [ADR 0015](0015-dependency-licences.md) and `ASSET004` already admit `MIT` for
  a committed file. `ASSET009` holds a _model file_ to the two Creative Commons licences, by its
  extension, and still does: what ships here is this repository's own packed file (D-3)

## Context

The people beside the realistic road were made from MakeHuman's base mesh and its own clothes, the
source ADR 0026 D-4 admits. The maintainer looked at them close to and rejected the faces twice, the
second time after they had been rebuilt with more triangles, better hair and seasonal clothes
(pull request #5045). MakeHuman's faces are one parametric head with a photograph of skin over it, and
no cut of it made a person who looked right at three metres.

Microsoft's Rocketbox is a library of rigged people and of movements for them, published by Microsoft
on GitHub. Each person has a face and clothes of their own. Three of them were tried in the game and
approved.

**Its licence is the MIT licence.** The repository's `LICENSE.md` was read at commit
`0943055db6ec570bcef9f2c8b41c9e5467c808f9` on 2026-12-28. It is the standard text under _"Copyright (c)
2020 Microsoft"_, it covers the repository it is in, and no file of the library that was read states
another. MIT asks for one thing: _"The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software."_

**The movements are what this repository had refused so far.** Its people walked and ran by a
formula, on the ruling of 2026-10-24. ADR 0049 D-9 read other sources of movement and kept them out for
their terms: Mixamo, and motion capture for non-commercial use. Rocketbox's movements are under the same
MIT text as its people.

## Decision

### D-1 — One row is added to the list of sources

This row is added to ADR 0049 D-10's **In** table, after ADR 0099's two. It is the whole of what D-10
gains:

| Source                            | Licence | Decided by   | For                                                                                     |
| --------------------------------- | ------- | ------------ | --------------------------------------------------------------------------------------- |
| **Microsoft's Rocketbox library** | `MIT`   | ADR 0121 D-1 | the people beside the realistic road and their movements, at the one commit named below |

- The commit is `0943055db6ec570bcef9f2c8b41c9e5467c808f9`. The pipeline's address for it is
  `https://raw.githubusercontent.com/microsoft/Microsoft-Rocketbox/` followed by that commit, so a later
  state of the library is refused before a request is made.
- **Twelve people**: Female_Adult_04, 06, 14 and 15, Female_Party_02, Sports_Female_02,
  Business_Female_02, Male_Adult_05, 12 and 18, Sports_Male_04 and Business_Male_07. A thirteenth
  needs the maintainer's yes first, then a pull request that names it, looks at its textures (D-4) and
  shows its face. It needs no new ADR.
- **The rider's own body does not change**, and neither does a scenery cyclist's: they stay
  MakeHuman's, in the rider's build and skeleton.
- The stylised world does not change.

### D-2 — Its movements are admitted with it

- The library's clips may be used for the people of D-1. The first are seven walks and two idles.
- The library's other ordinary, everyday movements may be used later without asking each time, at the
  same commit and under the same licence, each named in its pull request (question 2 below).
- No other outside source of movement is admitted by this. Mixamo stays barred.
- What the library's clips are not used for stays this project's own code: running, sitting on a bench
  and clapping, until a pull request replaces them.

### D-3 — What ships is made from it, and can be made again

- **The library's own files are never committed.** `inputs.lock.json` records each of the 79 that are
  read, by address, size and SHA-256.
- `process_rocketbox.py` and `rocketbox-people.ts` make four files of them: one packed file of bodies,
  three levels of detail and movements, and three pictures. `realistic:process --check` makes them again and
  compares byte for byte (ADR 0026 D-5).
- Hats and scarves are this repository's own work, knitted by the same script round four of the heads.

### D-4 — The credit, and no maker's mark

- Every row in `ASSETS.toml` names Microsoft as the creator, with the copyright line and the library's
  address. The app's Credits screen shows the works, and the licence in full, with that copyright line:
  the copy that ships is the library's own `LICENSE.md`, byte for byte.
- An MIT text carries a copyright line, so that copy serves this library alone. A second MIT source of
  art would need its own, and until it has one the screen says that work's licence is not described.
- **Nobody wears a maker's mark.** Every texture of the twelve was looked at, enlarged. Painted out, of
  the colour and of the relief: the stitching across the back pockets of Male_Adult_12 and
  Business_Male_07, the faint print on Male_Adult_12's T-shirt, the lettering and shapes on
  Male_Adult_18's shoes and under their soles, and the flame on Sports_Male_04's. The tattoo on
  Female_Party_02 is painted out too.

### D-5 — People, treated with care

- Nobody in the game is given a name, a nationality or an occupation, and no folder name of the library
  is shown to a rider.
- They are adults. If the library has children, they are not used.

### D-6 — The budget is the budget

- ADR 0026 D-6 and `realistic-budget.ts` hold. The people stay under 32 000 triangles a frame and take
  one draw call. They cast no shadow. The pull request that adopts them states what they cost the
  download and the texture memory.

### Questions for the maintainer, answered on 2026-12-29

1. **Is the wording accepted?** **Yes**: the people, their movements and the credit to Microsoft.
2. **May the library's other neutral movements be used later without a new ADR**, each named in its pull
   request? **Yes**, for ordinary, everyday movements of this same library, at the commit D-1 names and
   under the same licence. The answer covers no other source, and no new character model.

## Consequences

- The people beside the road have faces, hands and clothes of their own, and walk as people do.
- MIT is now the licence of files this app ships as art. A fork has to carry Microsoft's notice, and the
  Credits screen does it for them.
- None of the twelve has a winter coat or a hat. Four wear this project's own hat and scarf in winter, and
  the others wear what they have.
- It is one house style. A person from another library beside these would look out of place.
- The people's pictures are 512 px a tile. A closer look than a rider gets shows it.

## What was not verified

- **The tablet.** No moving ride has been measured with these people; #5005 owns it.
- Whether any person in the library was modelled on somebody. Nothing that was read says.
- The library's other people and movements: only the files that `inputs.lock.json` names were looked at.

## What was read, and when

- `LICENSE.md` of `https://github.com/microsoft/Microsoft-Rocketbox` at commit
  `0943055db6ec570bcef9f2c8b41c9e5467c808f9`, 2026-12-28. SHA-256
  `17474e386e0b9e1a700cc3d06b2b0882a2c376d9c6b49c7f8274409b8f8d2352`
- Every colour, normal and opacity picture of the twelve people, 2026-12-28, enlarged
