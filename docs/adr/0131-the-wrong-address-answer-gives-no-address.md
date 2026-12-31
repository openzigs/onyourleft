# ADR 0131: The answer at a wrong address does not give the admin pages' address

- **Status**: **Accepted**, 2026-12-30, by the maintainer
- **Date**: 2026-12-30
- **Deciders**: **the maintainer**. The separate security review of
  [#5169](https://github.com/openzigs/onyourleft/pull/5169) asked for the change, and the author wrote this
- **Issue**: [#5122](https://github.com/openzigs/onyourleft/issues/5122)
- **Number**: **0131**, the next free one after ADR 0130
- **Supersedes in part**: [ADR 0130](0130-administering-riders-from-a-computer.md) **D-2.9**, for the words
  *"with the new address"* in *"`localhost:<port>/admin` answers 421 with the new address"*, and the row of
  **D-2**'s table for a wrong `Host`, for the words *"with the right address"*. ADR 0130 gains one dated
  `## Amendments` pointer here ([ADR 0013](0013-adr-amendments.md)), and no other word of it is changed
- **Leaves standing**: everything else in ADR 0130, the rest of D-2.9 included: the name and how it is made,
  that it is not a secret, that only a command on the host changes it, and that the setup's passkey step gives
  a new owner the address

## Context

ADR 0130 D-2.9 gives the admin listener a name of its own, `oyl-` and eight letters and digits under
`.localhost`, so that another program on the owner's computer is not sent the sign-in. It also has the old
address, `localhost:<port>/admin`, answer with the new one, so that an owner with an old bookmark finds the way.

The two do not go together. A browser keeps cookies apart by name and not by port. So the name does its work
for as long as the other program does not know it, and the answer at a wrong address is given to anybody who
asks. Nothing opens to somebody who only knows the name: a page still needs a session, and a session a code or
a passkey. What is lost is the one thing the name was added for.

## Decision

**D-1. The answer at a wrong address says how to find the right one, and does not give it.**
It is still a 421, one page, the same for every path, and no cookie is read.

- **On the admin listener** it says that the admin pages have an address of their own, and gives the command
  that prints the address on the host, `operator admin-code`.
- **On a main listener that serves the admin pages** it says that they open at the server's web address, with
  `/admin` after it. That address is no secret, since every rider's app has it. The page describes it and does
  not repeat it, so one rule holds for both listeners.

**D-2. No other answer gives the admin listener's name to a request that did not come to that name and carries
no session**: not a redirect, a header, a refusal, or the setup before the instance is claimed.

**D-3. The owner learns the address from** the command on the host, the setup's passkey step once they have
claimed the instance, and the signed-in pages.

## Consequences

- An owner who opens an old bookmark runs a command instead of following a link. That is the cost. They need the
  same command for a one-time code anyway, because a passkey made at `localhost` does not work at the new
  address.
- A test asks every admin and setup path, by six methods and at eight wrong addresses, and looks for the name in
  every header and every page.
- The name is still no secret, and nothing may be let in for knowing it.

**What would make this wrong**: owners who cannot get back in because they do not find the command. The page
could then say more about where to run it, but still not the name.
