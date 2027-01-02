# ADR 0133: A suspended account's way out is recorded once an hour for each device, and is not a device's first sign-in

- **Status**: **Accepted**, 2027-01-01, under the maintainer's delegation for ordinary ADRs
- **Date**: 2027-01-01
- **Deciders**: **the maintainer**, by that delegation. The reviews of
  [#5310](https://github.com/openzigs/onyourleft/pull/5310) asked for the changes, and the author wrote this
- **Issue**: [#5122](https://github.com/openzigs/onyourleft/issues/5122), under the epic
  [#5120](https://github.com/openzigs/onyourleft/issues/5120)
- **Number**: **0133**, the next free one after ADR 0132
- **Supersedes in part**: [ADR 0130](0130-administering-riders-from-a-computer.md) **D-3**, for two things: that
  the cap never drops a `way_out` row, and that the kinds `new_device`, `recovery_code` and `mailed_code` are for
  the first session of a key whatever that session is. ADR 0130 gains one dated `## Amendments` pointer here
  ([ADR 0013](0013-adr-amendments.md)), and no other word of it is changed
- **Leaves standing**: everything else in ADR 0130 D-3. Above all, a new account and a new device are always
  recorded, no session is opened without its record while the records are on, and with them off nothing is recorded

## Context

ADR 0130 D-3 records each sign-in where the operator turns that on. Two of its rules did not do what they were for:

- **A suspended rider's way out** is a session of one hour that can only export or delete. D-3 writes a row for
  each, without a limit, while it limits refusals and the sign-ins of known devices. The second in an hour tells
  nobody anything that the first did not, and every row is in the rider's own export.
- **A device let in by a code is new at its first session.** When that session is the way out, the record says
  `way_out`. The next one, once the suspension is lifted, was then recorded as a known device's. So nothing said how
  the device had been let in, and the day's limit could leave its row out.

## Decision

**D-1. The first way out of a device in an hour is recorded, and the rest are counted.** The count is the hour's
`past_limit`, as for a refusal. The limit is for each device and not for the account, so the way out of one device
never hides that of another.

**D-2. A way out is not a device's first sign-in.** A device that was let in by a code and has used nothing but the way
out is recorded as `new_device`, `recovery_code` or `mailed_code` at its first full session, whatever its app says.

**D-3. One mark on the device's key remembers that**, `only_way_out`: yes or no, with no time and no place.

- It is set only while the records are on, because with them off the instance keeps nothing for them.
- It is taken off at the device's first full session, with the records on or off. Otherwise a device that was
  used for weeks with the records off would be called new when they are on again.
- It goes with the key when the account is erased.

## Consequences

- The record, and a rider's export, no longer grow with each way out. The hourly count says how many were left out.
- **A known limit**: a device that used the way out while the records were off is not recorded as new later. To know it,
  the instance would have to keep the mark while the operator has the records switched off. The device's addition is in
  the account's own change log in any case, with the code that let it in.

**What would make this wrong**: a need to know of each way out by itself, and not only that there were some in the hour.
