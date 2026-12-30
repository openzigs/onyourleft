# ADR 0110: The AI pacer and the AI bots on the hosted instance's key

- **Status**: **Accepted (2026-12-09)**, by the owner, on the owner's rulings of 2026-12-09 on the
  pull request #4044
- **Date**: 2026-12-09
- **Deciders**: **the owner**, who ruled on 2026-12-08 on
  [#4004](https://github.com/openzigs/onyourleft/issues/4004) to offer the AI bots and the AI pacer
  on the hosted beta, on the project's key, metered against the ceiling. The author writes the
  decision down; the owner accepted it on 2026-12-09
- **Issue**: [#4004](https://github.com/openzigs/onyourleft/issues/4004)
- **Number**: **0110**, the next free number on `main` on 2026-12-09; no open pull request claimed it
- **Supersedes, in part**:
  [ADR 0071](0071-model-chosen-lap-race-bot-tactics-during-a-ride.md) D-5.1 (*"No hosted model plays
  the bots, on any key"*) and
  [ADR 0072](0072-a-model-directs-the-bot-pacer-during-a-ride.md) D-8.1 (the same rule for the
  pacer), on the project's hosted instance only. Each gains a dated `## Amendments` pointer here
  ([ADR 0013](0013-adr-amendments.md)); no other ADR's body is edited
- **Relates to**:
  [ADR 0105](0105-a-project-run-hosted-instance-as-an-optional-service.md) (its entry of 2026-12-09
  records the ruling and points here; D-6.7: Share mode is refused off the hosted instance)

## Context

ADR 0071 D-5.1 and ADR 0072 D-8.1 say no hosted model plays the bots or the pacer, on any key. The
hosted beta has the project's key and a monthly allowance, and the owner ruled on 2026-12-08 to offer
the AI bots and the AI pacer on it. Both ADRs say their decisions are reversed only by a
superseding ADR, so the ruling needs one.

## Decision

1. **Where.** Only on the project's hosted instance, in Share mode, with
   `OYL_INSTANCE_AI_RIDE_MINUTES_PER_MONTH` above zero. On every other instance the rule of ADR 0071
   D-5.1 and ADR 0072 D-8.1 is unchanged: no hosted model plays the bots or the pacer.
2. **Whose key.** The project's key only. A rider who stores a key of their own, or an instance with
   the hosted model turned off for riders, is not offered the pacer or the bots on the service.
3. **How.** The same admission and reservation (`allowance.ts`, kind `ride-ai`), the same
   whose-key decision (`jobKeyHolder`) and the same consent and masking (`modelForSource`) as a
   write-up. Each call is admitted before any key is read and counted in the rider's monthly
   minutes, a minute with any call counted once. A call is never run unmetered. When the minutes or
   the ceiling are used the ride carries on with the device's own pacer and seeded bots.
4. **Consent.** The ride's own consent (ADR 0071 D-5.2) still gates every call, and names the
   service's origin where it named the local model's address. The shared-key consent gains a
   version of 2026-12-09 naming the pacer and the bots.
5. **The figure.** The minutes default to zero. The owner sets them after #4004's measurement
   (with [#3516](https://github.com/openzigs/onyourleft/issues/3516)).

## Consequences

- The pacer and the bots may send a ride's figures and closed words, masked, to the project's model
  provider, under a consent that names it. Nothing runs until the owner sets the minutes.
- A minute counted when the masking guard is missing after admission is not given back, and a rider
  who stores their own key mid-call may have that one call run on it. Both are documented edge cases
  of #4004.

## Questions for the owner

1. Accept this ADR, so ADR 0071 D-5.1 and ADR 0072 D-8.1 are superseded on the hosted instance?
   Recommendation: yes; it is the ruling of 2026-12-08, and every self-hosted instance is unchanged.
   **Answered 2026-12-09: accepted** (the owner's rulings of that day on #4044).
2. Which monthly minutes figure after the measurement? Recommendation: start at the 30 minutes
   ADR 0105's entry of 2026-12-04 proposed, and move it on the measured cost per riding hour.
   **Answered 2026-12-09**: it ships at **0**; the owner sets the figure in `.env` after the #3516
   measurement on the server.

---

## Amendments

Appended under [ADR 0013](0013-adr-amendments.md). Nothing above this line has been edited.

- **2026-12-30** — **[ADR 0129](0129-a-membership-for-riding-together-on-the-hosted-server.md)
  supersedes point 1 in part, from the day the beta ends** ([#5116](https://github.com/openzigs/onyourleft/issues/5116)).
  Until then nothing here changes. After it, the minutes of the AI pacer and the AI bots on the project's key
  belong to the AI tier. Point 3 stands: each call is still admitted and counted one by one.
