// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What a sign-in record says of where a sign-in came from** (#5122, ADR 0130
 * D-4): the kind of device, and the country.
 *
 * ⚠️ **This is where the internet address ends.** It is looked up once and
 * goes no further: what is answered is two letters or `unknown`, and nothing
 * that could be turned back into an address. `User-Agent` is never read.
 */

import type { SignInDevice, SignInOrigin } from '../store/sign-ins.ts';

/** The two apps' own origins: what the web view of each sends with every request. */
const ANDROID_APP_ORIGIN = 'https://localhost';
const IOS_APP_ORIGIN = 'capacitor://localhost';

/** The country of an address: two capital letters, or anything else for none. */
export type CountryOf = (address: string) => string | undefined;

/**
 * The kind of device an `Origin` header says. ⚠️ A claim: a caller can send
 * any header, so it decides nothing, and the page that shows it says so.
 */
export function signInDevice(origin: string | null): SignInDevice {
  if (origin === ANDROID_APP_ORIGIN) return 'android_app';
  if (origin === IOS_APP_ORIGIN) return 'ios_app';
  return origin !== null && /^https?:\/\/./.test(origin) ? 'browser' : 'unknown';
}

/** What a record keeps of a request: never the address, and never an error of the look-up. */
export function signInOrigin(
  device: SignInDevice,
  address: string | null,
  countryOf: CountryOf | undefined,
): SignInOrigin {
  let country: string | undefined;
  try {
    country = address === null ? undefined : countryOf?.(address);
  } catch {
    // A look-up that fails never fails a sign-in, and its error could hold the address.
    country = undefined;
  }
  return {
    device,
    country: country !== undefined && /^[A-Z]{2}$/.test(country) ? country : 'unknown',
  };
}
