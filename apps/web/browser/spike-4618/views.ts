// SPDX-License-Identifier: AGPL-3.0-or-later

/** Spike #4618: the six fixed ride-camera views of spike 0050, metres along the Central Park loop. */
export const VIEWS = [
  { id: 'v1-water', at: 100 },
  { id: 'v2-bend', at: 400 },
  { id: 'v3-trees', at: 700 },
  { id: 'v4-road', at: 1300 },
  { id: 'v5-wide', at: 1600 },
  { id: 'v6-buildings', at: 1900 },
  // Added after the plan was committed: the plan's labels were one view out, and the
  // conifers and broadleaves close to the road stand here.
  { id: 'v7-added-trees', at: 1000 },
] as const;
