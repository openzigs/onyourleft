// SPDX-License-Identifier: Apache-2.0

/**
 * What an instance answers as `reporterAthleteId` for a report a ROOM made
 * itself, once the rider it is about erased their account and the report lost
 * its figures (#5309). **Nobody's account**: an athlete id is 32 hexadecimal
 * characters, and this is not.
 *
 * ⚠️ It is there for the apps released up to v0.11.0. They read `null` beside
 * no figures as a broken answer, and then show a moderator nothing at all. An
 * app that knows the value reads it as `null`: the room filed it. In the
 * instance's own store such a report has no reporter.
 */
export const ROOM_REPORTER = 'a-room';
