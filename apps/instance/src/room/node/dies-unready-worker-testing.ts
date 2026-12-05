// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A room worker that exits before it ever says it is ready — so a router test
 * can hold a socket waiting for that readiness and see it answered when the
 * worker dies (#3749's review). Test support, never forked by the instance.
 */

setTimeout(() => process.exit(1), 400);
