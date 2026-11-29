// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The iOS app's icon and launch screen — #1759, the counterpart of Android's
 * #999 (`../android/night-colours.test.ts`).
 *
 * The launch screen is the page's canvas before the page paints, in either
 * system appearance: its background is the colour set `LaunchBackground`,
 * which carries one colour for the default appearance and one for dark, each
 * held here to the canvas the page STARTS on in that appearance
 * (`theme-selection.ts` `DEFAULT_THEME_CHOICE`, imported rather than copied, as
 * `night-colours.test.ts` imports it). Capacitor's splash plugin shows the same
 * storyboard until the page has painted (`SplashScreen.swift` instantiates
 * `UILaunchStoryboardName`), and the WebView behind the page is the same colour
 * (`capacitor.config.ts` `ios.backgroundColor`).
 *
 * The icon is the Android launcher's: every picture in the icon set and the
 * launch mark is an output of the brand pipeline (`apps/web/tools/brand/
 * brand.json`), the same source, family and kind as the Android icons, so no
 * new artwork or licence enters. `brand/provenance.test.ts` holds each one's
 * `ASSETS.toml` row and its shape.
 *
 * ⚠️ What this reads is the SOURCE: the asset catalog and the storyboard as
 * committed. The `ios` job of `rules.yml` reads the BUILT app — the compiled
 * `Assets.car`'s icon sizes and launch colours in each appearance, the built
 * `Info.plist` and the `capacitor.config.json` Capacitor loads
 * (`tools/ios-ci.mjs built-app`) — and fails on any warning from the asset
 * compiler (`tools/ios-ci.mjs catalog`). That a device shows no light frame on
 * a cold start is a check on a device, not here.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { DEFAULT_THEME_CHOICE, resolveTheme } from '../../../web/src/design/theme-selection';
import { paletteColours } from '../../../web/src/design/tokens';
import config from '../../capacitor.config';

const REPOSITORY = join(import.meta.dirname, '../../../..');
const APP = join(REPOSITORY, 'apps/mobile/ios/App/App');
const CATALOG = join(APP, 'Assets.xcassets');
const read = (path: string): string => readFileSync(join(APP, path), 'utf8');

/** The canvas the page starts in on a device that does or does not prefer dark. */
const startingCanvas = (devicePrefersDark: boolean): string =>
  paletteColours(resolveTheme(DEFAULT_THEME_CHOICE, devicePrefersDark)).canvas;

interface BrandOutput {
  readonly path: string;
  readonly family: string;
  readonly kind: string;
  readonly size: number;
}

const brand = JSON.parse(
  readFileSync(join(REPOSITORY, 'apps/web/tools/brand/brand.json'), 'utf8'),
) as { readonly outputs: readonly BrandOutput[] };

// --- The colour set ------------------------------------------------------------

interface ColourEntry {
  readonly idiom?: string;
  readonly appearances?: readonly { appearance: string; value: string }[];
  readonly color?: {
    readonly 'color-space'?: string;
    readonly components?: Readonly<Record<string, string>>;
  };
}

/** One component as Xcode writes it: `0x10`, `16` or `0.063`, as 0–255. */
function component(text: string | undefined): number {
  if (text === undefined) return Number.NaN;
  if (/^0x[0-9a-f]{1,2}$/i.test(text)) return Number.parseInt(text.slice(2), 16);
  const value = Number(text);
  return text.includes('.') ? Math.round(value * 255) : value;
}

/** An entry's colour as `#rrggbb`, or a description of why it is not one. */
function hex(entry: ColourEntry | undefined): string {
  if (entry === undefined) return 'missing';
  const { color } = entry;
  if (color?.['color-space'] !== 'srgb') return `in ${String(color?.['color-space'])}, not sRGB`;
  const parts = color.components ?? {};
  // Xcode writes alpha as a fraction, `1.000`.
  if (Number(parts['alpha']) !== 1) return 'not opaque';
  return `#${['red', 'green', 'blue']
    .map((name) => component(parts[name]).toString(16).padStart(2, '0'))
    .join('')}`;
}

/** The colour set's entry for the default appearance or for dark. */
function appearance(entries: readonly ColourEntry[], dark: boolean): ColourEntry | undefined {
  const found = entries.filter((entry) => {
    const luminosity = entry.appearances?.find((item) => item.appearance === 'luminosity');
    return dark ? luminosity?.value === 'dark' : entry.appearances === undefined;
  });
  return found.length === 1 ? found[0] : undefined;
}

const launchBackground = (
  JSON.parse(read('Assets.xcassets/LaunchBackground.colorset/Contents.json')) as {
    colors: ColourEntry[];
  }
).colors;

describe('the launch background follows the system appearance — #1759', () => {
  it('is the canvas the page starts on, in the default appearance', () => {
    expect(hex(appearance(launchBackground, false))).toBe(startingCanvas(false));
  });

  it('is the canvas the page starts on, in dark mode', () => {
    expect(hex(appearance(launchBackground, true))).toBe(startingCanvas(true));
  });

  it('declares a colour for dark mode of its own, not one colour for both', () => {
    // A set with no dark entry draws its default in dark mode: it would pass
    // the two cases above today, while the page starts dark in both, and stop
    // following the appearance the day one of them changes.
    expect(launchBackground).toHaveLength(2);
    expect(appearance(launchBackground, true)).toBeDefined();
  });
});

// --- The storyboard ------------------------------------------------------------

const storyboard = read('Base.lproj/LaunchScreen.storyboard');

/** The launch view controller's root view, with its subviews cut out. */
function rootView(xml: string): string {
  const view = /<view key="view"[\s\S]*?<\/view>/.exec(xml)?.[0] ?? '';
  return view.replace(/<subviews>[\s\S]*?<\/subviews>/, '');
}

describe('the launch storyboard draws the launch background — #1759', () => {
  it('is the storyboard the app launches with', () => {
    expect(
      /<key>UILaunchStoryboardName<\/key>\s*<string>([^<]*)<\/string>/.exec(
        read('Info.plist'),
      )?.[1],
    ).toBe('LaunchScreen');
    expect(storyboard).toMatch(/launchScreen="YES"/);
  });

  it('paints its root view with the colour set, not a system colour or a fixed one', () => {
    const backgrounds = [
      ...rootView(storyboard).matchAll(/<color key="backgroundColor"([^>]*)\/>/g),
    ];
    expect(backgrounds.map((match) => match[1]?.trim())).toEqual(['name="LaunchBackground"']);
  });

  it('declares the colour set by name, with the same colour as Interface Builder’s fallback', () => {
    const named =
      /<namedColor name="LaunchBackground">\s*<color ([^>]*)\/>/.exec(storyboard)?.[1] ?? '';
    const channel = (name: string): string =>
      Math.round(Number(new RegExp(`${name}="([^"]+)"`).exec(named)?.[1]) * 255)
        .toString(16)
        .padStart(2, '0');
    expect(`#${channel('red')}${channel('green')}${channel('blue')}`).toBe(startingCanvas(true));
  });

  it('centres the launch mark at its own size rather than filling the screen with it', () => {
    // Capacitor's template filled the screen with its white splash picture,
    // aspect-fill: the light frame this issue removes.
    const image = /<imageView ([^>]*)>/.exec(storyboard)?.[1] ?? '';
    expect(image).toMatch(/\bimage="Splash"/);
    expect(image).toMatch(/\bcontentMode="center"/);
    expect(storyboard).not.toMatch(/scaleAspectFill|systemBackgroundColor/);
    for (const axis of ['centerX', 'centerY']) {
      expect(storyboard).toMatch(
        new RegExp(`firstItem="snD-IY-ifK" firstAttribute="${axis}" secondItem="Ze5-6b-2t3"`),
      );
    }
  });
});

describe('the WebView behind the page is the canvas too — #1759', () => {
  it('is the canvas the page starts on in either appearance', () => {
    expect(config.ios.backgroundColor.toLowerCase()).toBe(startingCanvas(false));
    expect(config.ios.backgroundColor.toLowerCase()).toBe(startingCanvas(true));
  });

  it('leaves the splash plugin no colour of its own to paint over the storyboard’s', () => {
    // `SplashScreen.swift` paints `plugins.SplashScreen.backgroundColor` over
    // the launch storyboard's view: one fixed colour in both appearances.
    expect(config.plugins.SplashScreen).not.toHaveProperty('backgroundColor');
  });
});

// --- The pictures --------------------------------------------------------------

interface ImageEntry {
  readonly filename?: string;
  readonly idiom: string;
  readonly scale: string;
  readonly size?: string;
}

const imagesOf = (set: string): readonly ImageEntry[] =>
  (JSON.parse(read(`Assets.xcassets/${set}/Contents.json`)) as { images: ImageEntry[] }).images;

/** A PNG's width, height and colour type, from its IHDR chunk. */
function ihdr(path: string): { width: number; height: number; colourType: number } {
  const bytes = readFileSync(path);
  expect(bytes.subarray(12, 16).toString('latin1'), path).toBe('IHDR');
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
    colourType: bytes[25] ?? -1,
  };
}

const brandOutput = (set: string, filename: string): BrandOutput | undefined =>
  brand.outputs.find(
    (output) => output.path === `apps/mobile/ios/App/App/Assets.xcassets/${set}/${filename}`,
  );

describe.each(['AppIcon.appiconset', 'Splash.imageset'])('%s', (set) => {
  it('holds no picture its Contents.json does not name', () => {
    // `actool` warns of an "unassigned child" and ships it in no rendition.
    const named = new Set(imagesOf(set).map((image) => image.filename));
    const files = readdirSync(join(CATALOG, set)).filter((name) => name.endsWith('.png'));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) expect(named.has(file), file).toBe(true);
  });
});

describe('the app icon is the Android launcher’s — #1759', () => {
  const icons = imagesOf('AppIcon.appiconset');

  it.each(icons)('$idiom $size @$scale is a brand-pipeline square icon of its size', (image) => {
    const filename = image.filename ?? '';
    const output = brandOutput('AppIcon.appiconset', filename);
    // The family and kind the Android launcher icons are (`mipmap-*/ic_launcher.png`).
    expect(output?.family, filename).toBe('icon');
    expect(output?.kind, filename).toBe('square');
    const points = Number(/^([\d.]+)x\1$/.exec(image.size ?? '')?.[1]);
    const pixels = points * Number.parseInt(image.scale, 10);
    expect(output?.size, filename).toBe(pixels);
    const header = ihdr(join(CATALOG, 'AppIcon.appiconset', filename));
    expect([header.width, header.height], filename).toEqual([pixels, pixels]);
    // Truecolour with no alpha: App Store Connect refuses an icon with one.
    expect(header.colourType, filename).toBe(2);
  });

  it('is drawn from the same source as the Android launcher icon', () => {
    const android = brand.outputs.find((output) =>
      output.path.endsWith('mipmap-xxxhdpi/ic_launcher.png'),
    );
    const ios = brandOutput('AppIcon.appiconset', 'AppIcon-1024.png');
    expect(ios?.family).toBe(android?.family);
    expect(ios?.kind).toBe(android?.kind);
  });
});

describe('the launch mark is the Android splash mark — #1759', () => {
  it.each(imagesOf('Splash.imageset'))('@$scale is the brand pipeline’s splash mark', (image) => {
    const filename = image.filename ?? '';
    const output = brandOutput('Splash.imageset', filename);
    // The kind Android 12's splash draws (`drawable-*/oyl_splash_mark.png`):
    // the mark on nothing, so the launch background is all that is behind it.
    expect(output?.kind, filename).toBe('splash');
    const pixels = 288 * Number.parseInt(image.scale, 10);
    expect(output?.size, filename).toBe(pixels);
    const header = ihdr(join(CATALOG, 'Splash.imageset', filename));
    expect([header.width, header.height], filename).toEqual([pixels, pixels]);
  });

  it('is drawn at the 288 points the storyboard reserves for it', () => {
    expect(storyboard).toMatch(/<image name="Splash" width="288" height="288"\/>/);
    expect(imagesOf('Splash.imageset').map((image) => image.scale)).toEqual(['1x', '2x', '3x']);
  });
});
