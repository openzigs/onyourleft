// SPDX-License-Identifier: Apache-2.0

/**
 * **Three scripted rides as `main` rode them before #3425** — the logs
 * `rotation.test.ts` holds a line set up without `RotationSetup.riderPullMs`
 * to, so that absent it the rotation is exactly `main`'s at `1642e0ca6`.
 *
 * Generated once from `main`'s `rotation.ts` through `line-testing.ts`
 * §`rideLine`, with the scripts `rotation.test.ts` names: an entry for each
 * window in which the line's phase, its order, the rider's role, the
 * requests or the running pull changed. Each is `[atMs, phase, order joined
 * by "/", the rider's role, the requests joined by ",", the pull as
 * "by@fromMs-endsAtMs" or null]`. A pull's end carries the seeded variation,
 * so a draw out of turn shows here too. Never edited by hand.
 *
 * **Re-captured once for #3633**, through the same scripts, from the code
 * that lays the scripted line out at its real length (`line-testing.ts`
 * §`SCRIPT_WHEEL_GAP_METRES`). Checked when re-captured: every ride has the
 * entries it had, with the same phase, order, role, requests and pull's
 * rider in each; only the instants moved, by 5 to 7 s, as each change aside
 * runs longer while the longer line comes past, and each pull's end with them.
 */

/** One logged window. @see the file comment */
export type MainLogEntry = readonly [
  atMs: number,
  phase: string,
  order: string,
  role: string,
  requests: string,
  pull: string | null,
];

export const ROTATION_MAIN_LOGS: Readonly<
  Record<'pressed' | 'faded' | 'sitting', readonly MainLogEntry[]>
> = {
  pressed: [
    [0, 'steady', 'b1/b2/b3/you', 'last-wheel', '', 'b1@0-28804.281470775604'],
    [29000, 'changing', 'b2/b3/you', 'last-wheel', '', 'b2@29000-58790.1333508268'],
    [36000, 'latching', 'b2/b3/you', 'last-wheel', '', 'b2@29000-58790.1333508268'],
    [37000, 'steady', 'b2/b3/you/b1', 'in-line', '', 'b2@29000-58790.1333508268'],
    [59000, 'changing', 'b3/you/b1', 'second-wheel', '', 'b3@59000-89678.66332782432'],
    [66000, 'latching', 'b3/you/b1', 'second-wheel', '', 'b3@59000-89678.66332782432'],
    [67000, 'steady', 'b3/you/b1/b2', 'second-wheel', '', 'b3@59000-89678.66332782432'],
    [90000, 'changing', 'you/b1/b2', 'on-front', '', 'you@90000-120000'],
    [97000, 'latching', 'you/b1/b2', 'on-front', '', 'you@90000-120000'],
    [98000, 'steady', 'you/b1/b2/b3', 'on-front', '', 'you@90000-120000'],
    [120000, 'changing', 'b1/b2/b3', 'drifting-back', '', 'b1@120000-146704.76806014776'],
    [127000, 'latching', 'b1/b2/b3', 'latching', '', 'b1@120000-146704.76806014776'],
    [128000, 'steady', 'b1/b2/b3/you', 'last-wheel', '', 'b1@120000-146704.76806014776'],
    [147000, 'changing', 'b2/b3/you', 'last-wheel', '', 'b2@147000-177430.97561739385'],
    [154000, 'latching', 'b2/b3/you', 'last-wheel', '', 'b2@147000-177430.97561739385'],
    [155000, 'steady', 'b2/b3/you/b1', 'in-line', '', 'b2@147000-177430.97561739385'],
    [178000, 'changing', 'b3/you/b1', 'second-wheel', '', 'b3@178000-210840.87455412373'],
    [185000, 'latching', 'b3/you/b1', 'second-wheel', '', 'b3@178000-210840.87455412373'],
    [186000, 'steady', 'b3/you/b1/b2', 'second-wheel', '', 'b3@178000-210840.87455412373'],
    [211000, 'changing', 'you/b1/b2', 'on-front', '', 'you@211000-241000'],
    [218000, 'latching', 'you/b1/b2', 'on-front', '', 'you@211000-241000'],
    [219000, 'steady', 'you/b1/b2/b3', 'on-front', '', 'you@211000-241000'],
    [241000, 'changing', 'b1/b2/b3', 'drifting-back', '', 'b1@241000-270143.47999304533'],
    [248000, 'latching', 'b1/b2/b3', 'latching', '', 'b1@241000-270143.47999304533'],
    [249000, 'steady', 'b1/b2/b3/you', 'last-wheel', '', 'b1@241000-270143.47999304533'],
    [271000, 'changing', 'b2/b3/you', 'last-wheel', '', 'b2@271000-302457.9816494882'],
    [278000, 'latching', 'b2/b3/you', 'last-wheel', '', 'b2@271000-302457.9816494882'],
    [279000, 'steady', 'b2/b3/you/b1', 'in-line', '', 'b2@271000-302457.9816494882'],
    [303000, 'changing', 'b3/you/b1', 'second-wheel', '', 'b3@303000-332098.3500229195'],
    [310000, 'latching', 'b3/you/b1', 'second-wheel', '', 'b3@303000-332098.3500229195'],
    [311000, 'steady', 'b3/you/b1/b2', 'second-wheel', '', 'b3@303000-332098.3500229195'],
    [333000, 'changing', 'you/b1/b2', 'on-front', '', 'you@333000-363000'],
    [340000, 'latching', 'you/b1/b2', 'on-front', '', 'you@333000-363000'],
    [341000, 'steady', 'you/b1/b2/b3', 'on-front', '', 'you@333000-363000'],
    [363000, 'changing', 'b1/b2/b3', 'drifting-back', '', 'b1@363000-389328.06279167533'],
    [370000, 'latching', 'b1/b2/b3', 'latching', '', 'b1@363000-389328.06279167533'],
    [371000, 'steady', 'b1/b2/b3/you', 'last-wheel', '', 'b1@363000-389328.06279167533'],
    [390000, 'changing', 'b2/b3/you', 'last-wheel', '', 'b2@390000-424207.2670633346'],
    [397000, 'latching', 'b2/b3/you', 'last-wheel', '', 'b2@390000-424207.2670633346'],
    [398000, 'steady', 'b2/b3/you/b1', 'in-line', '', 'b2@390000-424207.2670633346'],
  ],
  faded: [
    [0, 'steady', 'b1/b2/b3/you', 'last-wheel', '', 'b1@0-27779.040409326553'],
    [28000, 'changing', 'b2/b3/you', 'last-wheel', '', 'b2@28000-60642.06089798361'],
    [35000, 'latching', 'b2/b3/you', 'last-wheel', '', 'b2@28000-60642.06089798361'],
    [36000, 'steady', 'b2/b3/you/b1', 'in-line', '', 'b2@28000-60642.06089798361'],
    [61000, 'changing', 'b3/you/b1', 'second-wheel', '', 'b3@61000-91424.41112780944'],
    [68000, 'latching', 'b3/you/b1', 'second-wheel', '', 'b3@61000-91424.41112780944'],
    [69000, 'steady', 'b3/you/b1/b2', 'second-wheel', '', 'b3@61000-91424.41112780944'],
    [92000, 'changing', 'you/b1/b2', 'on-front', '', 'you@92000-122000'],
    [99000, 'latching', 'you/b1/b2', 'on-front', '', 'you@92000-122000'],
    [100000, 'steady', 'you/b1/b2/b3', 'on-front', '', 'you@92000-122000'],
    [122000, 'steady', 'you/b1/b2/b3', 'on-front', 'pull-off-due', 'you@92000-122000'],
    [123000, 'steady', 'you/b1/b2/b3', 'on-front', '', 'you@92000-122000'],
    [125000, 'steady', 'you/b1/b2/b3', 'on-front', '', 'you@92000-122000'],
    [130000, 'changing', 'b1/b2/b3', 'drifting-back', '', 'b1@130000-158377.89612442255'],
    [137000, 'latching', 'b1/b2/b3', 'latching', '', 'b1@130000-158377.89612442255'],
    [138000, 'steady', 'b1/b2/b3/you', 'last-wheel', '', 'b1@130000-158377.89612442255'],
    [159000, 'changing', 'b2/b3/you', 'last-wheel', '', 'b2@159000-191037.05359708518'],
    [166000, 'latching', 'b2/b3/you', 'last-wheel', '', 'b2@159000-191037.05359708518'],
    [167000, 'steady', 'b2/b3/you/b1', 'in-line', '', 'b2@159000-191037.05359708518'],
    [192000, 'changing', 'b3/you/b1', 'second-wheel', '', 'b3@192000-220919.39786681905'],
    [199000, 'latching', 'b3/you/b1', 'second-wheel', '', 'b3@192000-220919.39786681905'],
    [200000, 'steady', 'b3/you/b1/b2', 'second-wheel', '', 'b3@192000-220919.39786681905'],
    [221000, 'changing', 'you/b1/b2', 'on-front', '', 'you@221000-251000'],
    [228000, 'latching', 'you/b1/b2', 'on-front', '', 'you@221000-251000'],
    [229000, 'steady', 'you/b1/b2/b3', 'on-front', '', 'you@221000-251000'],
    [251000, 'steady', 'you/b1/b2/b3', 'on-front', 'pull-off-due', 'you@221000-251000'],
    [252000, 'steady', 'you/b1/b2/b3', 'on-front', '', 'you@221000-251000'],
    [254000, 'steady', 'you/b1/b2/b3', 'on-front', '', 'you@221000-251000'],
    [259000, 'changing', 'b1/b2/b3', 'drifting-back', '', 'b1@259000-286384.1775675118'],
    [266000, 'latching', 'b1/b2/b3', 'latching', '', 'b1@259000-286384.1775675118'],
    [267000, 'steady', 'b1/b2/b3/you', 'last-wheel', '', 'b1@259000-286384.1775675118'],
    [287000, 'changing', 'b2/b3/you', 'last-wheel', '', 'b2@287000-318630.39999991655'],
    [294000, 'latching', 'b2/b3/you', 'last-wheel', '', 'b2@287000-318630.39999991655'],
    [295000, 'steady', 'b2/b3/you/b1', 'in-line', '', 'b2@287000-318630.39999991655'],
    [319000, 'changing', 'b3/you/b1', 'second-wheel', '', 'b3@319000-346135.9374737367'],
    [326000, 'latching', 'b3/you/b1', 'second-wheel', '', 'b3@319000-346135.9374737367'],
    [327000, 'steady', 'b3/you/b1/b2', 'second-wheel', '', 'b3@319000-346135.9374737367'],
    [347000, 'changing', 'you/b1/b2', 'on-front', '', 'you@347000-377000'],
    [354000, 'latching', 'you/b1/b2', 'on-front', '', 'you@347000-377000'],
    [355000, 'steady', 'you/b1/b2/b3', 'on-front', '', 'you@347000-377000'],
    [377000, 'steady', 'you/b1/b2/b3', 'on-front', 'pull-off-due', 'you@347000-377000'],
    [378000, 'steady', 'you/b1/b2/b3', 'on-front', '', 'you@347000-377000'],
    [380000, 'steady', 'you/b1/b2/b3', 'on-front', '', 'you@347000-377000'],
    [385000, 'changing', 'b1/b2/b3', 'drifting-back', '', 'b1@385000-412124.1548123956'],
    [392000, 'latching', 'b1/b2/b3', 'latching', '', 'b1@385000-412124.1548123956'],
    [393000, 'steady', 'b1/b2/b3/you', 'last-wheel', '', 'b1@385000-412124.1548123956'],
  ],
  sitting: [
    [0, 'steady', 'b1/b2/b3/you', 'last-wheel', '', 'b1@0-29679.406650960445'],
    [30000, 'changing', 'b2/b3/you', 'last-wheel', '', 'b2@30000-60234.972084090114'],
    [37000, 'latching', 'b2/b3/you', 'last-wheel', '', 'b2@30000-60234.972084090114'],
    [38000, 'steady', 'b2/b3/you/b1', 'in-line', '', 'b2@30000-60234.972084090114'],
    [61000, 'changing', 'b3/you/b1', 'second-wheel', '', 'b3@61000-88531.15587169304'],
    [68000, 'latching', 'b3/you/b1', 'second-wheel', '', 'b3@61000-88531.15587169304'],
    [69000, 'steady', 'b3/you/b1/b2', 'second-wheel', '', 'b3@61000-88531.15587169304'],
    [89000, 'changing', 'you/b1/b2', 'on-front', '', 'you@89000-119000'],
    [96000, 'latching', 'you/b1/b2', 'on-front', '', 'you@89000-119000'],
    [97000, 'steady', 'you/b1/b2/b3', 'on-front', '', 'you@89000-119000'],
    [119000, 'steady', 'you/b1/b2/b3', 'on-front', 'pull-off-due', 'you@89000-119000'],
    [120000, 'steady', 'b1/you/b2/b3', 'sitting-in', '', 'b1@120000-150124.9683138728'],
    [151000, 'changing', 'b2/you/b3', 'sitting-in', '', 'b2@151000-181648.83138302714'],
    [161000, 'latching', 'b2/you/b3', 'sitting-in', '', 'b2@151000-181648.83138302714'],
    [162000, 'steady', 'b2/you/b3/b1', 'sitting-in', '', 'b2@151000-181648.83138302714'],
    [182000, 'changing', 'b3/you/b1', 'sitting-in', '', 'b3@182000-213698.9287766628'],
    [192000, 'latching', 'b3/you/b1', 'sitting-in', '', 'b3@182000-213698.9287766628'],
    [193000, 'steady', 'b3/you/b1/b2', 'sitting-in', '', 'b3@182000-213698.9287766628'],
    [214000, 'changing', 'b1/you/b2', 'sitting-in', '', 'b1@214000-240899.70258921385'],
    [224000, 'latching', 'b1/you/b2', 'sitting-in', '', 'b1@214000-240899.70258921385'],
    [225000, 'steady', 'b1/you/b2/b3', 'sitting-in', '', 'b1@214000-240899.70258921385'],
    [241000, 'changing', 'b2/you/b3', 'sitting-in', '', 'b2@241000-273055.5811335519'],
    [251000, 'latching', 'b2/you/b3', 'sitting-in', '', 'b2@241000-273055.5811335519'],
    [252000, 'steady', 'b2/you/b3/b1', 'sitting-in', '', 'b2@241000-273055.5811335519'],
    [274000, 'changing', 'b3/you/b1', 'sitting-in', '', 'b3@274000-302299.3075521663'],
    [284000, 'latching', 'b3/you/b1', 'sitting-in', '', 'b3@274000-302299.3075521663'],
    [285000, 'steady', 'b3/you/b1/b2', 'sitting-in', '', 'b3@274000-302299.3075521663'],
  ],
};
