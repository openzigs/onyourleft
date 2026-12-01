// SPDX-License-Identifier: AGPL-3.0-or-later

// CoreBluetooth state restoration for a ride (#1763), the decisions only.
//
// Apple's Core Bluetooth Background Processing guide: a central manager
// created with a restore identifier is preserved when iOS terminates the app
// to reclaim memory, and iOS relaunches the app in the background for that
// manager's pending connections and connected peripherals. The app must
// re-create the manager with the SAME identifier as it launches, and is then
// handed `willRestoreState` with the peripherals it had. A rider's force-quit
// is never restored.
//
// The owner's decision of 2026-12-01 on #1763: our own central, as spike
// #3602's probe did, beside `@capacitor-community/bluetooth-le`, which keeps
// GATT. This central's only work is to hold a connection request to each of
// the ride's sensors while a ride is active, so that iOS has a reason to bring
// the app back.
//
// Nothing here formats an identifier into text (CLAUDE.md §6): a sensor's
// UUID is not a coordinate, but nothing needs to print it either.

import CoreBluetooth
import Foundation

/// A peripheral as restoration needs it: `CBPeripheral` in the app, a fake in
/// the tests, because no `CBPeripheral` can be made outside CoreBluetooth.
public protocol RestorablePeripheral: AnyObject {
    var identifier: UUID { get }
}

extension CBPeripheral: RestorablePeripheral {}

/// What to do with the peripherals a central holds, against the ride's held list.
public struct RestorationPlan: Equatable {
    /// Held, and not yet held by the central: retrieve each and ask to connect.
    public let connect: [UUID]
    /// Held by the central and no longer by the ride: cancel each.
    public let cancel: [UUID]
}

public enum RideRestoration {
    /// The central's restore identifier. ⚠️ Constant: DTS warns that an
    /// identifier that changes between launches restores nothing.
    public static let restoreIdentifier = "dev.openzigs.onyourleft.ride-restoration"

    /// The peripherals to re-adopt from `willRestoreState`'s dictionary: each
    /// one under `CBCentralManagerRestoredStatePeripheralsKey`, once per
    /// identifier, in the order given. A dictionary with no such key, or one
    /// whose value is not a list of peripherals, re-adopts none.
    public static func peripheralsToAdopt<Peripheral: RestorablePeripheral>(
        from state: [String: Any], as _: Peripheral.Type
    ) -> [Peripheral] {
        guard let restored = state[CBCentralManagerRestoredStatePeripheralsKey] as? [Any] else {
            return []
        }
        var seen = Set<UUID>()
        return restored.compactMap { $0 as? Peripheral }.filter { seen.insert($0.identifier).inserted }
    }

    /// The identifiers a ride asked to hold, from the bridge: each string that
    /// is a UUID, once, in the order given. Anything else is dropped.
    public static func identifiers(from values: [Any]) -> [UUID] {
        var seen = Set<UUID>()
        return values.compactMap { ($0 as? String).flatMap(UUID.init(uuidString:)) }
            .filter { seen.insert($0).inserted }
    }

    /// What the central must do so that it holds exactly the held list.
    public static func plan(held: [UUID], adopted: [UUID]) -> RestorationPlan {
        let heldSet = Set(held)
        let adoptedSet = Set(adopted)
        return RestorationPlan(
            connect: held.filter { !adoptedSet.contains($0) },
            cancel: adopted.filter { !heldSet.contains($0) })
    }

    /// Whether the app must create the central as it launches: a ride was
    /// holding sensors when the app last ran, or iOS relaunched the app for
    /// this central (`launchOptions[.bluetoothCentrals]`).
    public static func startsAtLaunch(held: [UUID], launchCentrals: [String]) -> Bool {
        !held.isEmpty || launchCentrals.contains(restoreIdentifier)
    }

    /// The held list that survives into this launch. A hold belongs to a ride
    /// that was running when iOS ended the app, and iOS says so by relaunching
    /// it for this central (`launchOptions[.bluetoothCentrals]`). Any other
    /// launch (the rider opening the app, a force-quit and reopen, a crash
    /// restart) found the ride gone or recovered by the web side, which holds
    /// again when it continues one. Keeping the list would re-issue
    /// never-expiring connects to sensors no ride is using, for ever.
    public static func heldAtLaunch(held: [UUID], launchCentrals: [String]) -> [UUID] {
        launchCentrals.contains(restoreIdentifier) ? held : []
    }

    /// Whether this launch is iOS bringing back a ride it ended: it relaunched
    /// the app for this central, and a ride was holding sensors when it did.
    /// The owner's ruling of 2026-12-01 on #1763: on exactly this launch the
    /// web side carries the recovered ride on recording with no press. Any
    /// other launch (the rider opening the app after a crash or a force-quit)
    /// is not one, and the ride is offered back as before.
    public static func relaunchedForRide(held: [UUID], launchCentrals: [String]) -> Bool {
        !held.isEmpty && launchCentrals.contains(restoreIdentifier)
    }

    /// The longest wait before a held sensor that failed to connect is asked again.
    public static let longestRetryDelay: TimeInterval = 60

    /// The wait before asking again for a held sensor whose connect has
    /// failed `failures` times in a row (one or more): 1 s, doubling, up to
    /// `longestRetryDelay`. A sensor that refuses at once (a pairing or
    /// encryption failure) would otherwise be a tight connect-and-fail loop.
    public static func retryDelay(afterFailures failures: Int) -> TimeInterval {
        let doublings = min(max(failures, 1) - 1, 6)
        return min(TimeInterval(1 << doublings), longestRetryDelay)
    }

    /// The disconnected peripherals to ask to connect now: every one but those
    /// still waiting out a failed connect's back-off.
    public static func connectNow(disconnected: [UUID], waiting: Set<UUID>) -> [UUID] {
        disconnected.filter { !waiting.contains($0) }
    }

    /// The held list as it is kept on disk: one UUID a line.
    public static func encodeHeld(_ held: [UUID]) -> Data {
        Data(held.map(\.uuidString).joined(separator: "\n").utf8)
    }

    /// The held list read back. Missing or unreadable is none; a line that is
    /// not a UUID is dropped rather than failing the rest.
    public static func decodeHeld(_ data: Data?) -> [UUID] {
        guard let data, let text = String(data: data, encoding: .utf8) else { return [] }
        return identifiers(from: text.split(separator: "\n").map { String($0) })
    }
}
