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

/// A characteristic as the subscription needs it: `CBCharacteristic` in the
/// app, a fake in the tests.
public protocol SubscribableCharacteristic: AnyObject {
    var uuid: CBUUID { get }
    var isNotifying: Bool { get }
}

extension CBCharacteristic: SubscribableCharacteristic {}

/// What to do with the peripherals a central holds, against the ride's held list.
public struct RestorationPlan: Equatable {
    /// Held, and not yet held by the central: retrieve each and ask to connect.
    public let connect: [UUID]
    /// Held by the central and no longer by the ride: cancel each.
    public let cancel: [UUID]
}

/// What a ride holds for restoration: its sensors, and the recording it is
/// writing, which names the one ride a relaunch may carry on. A joined room
/// with no ride holds sensors and names no recording.
public struct HeldRide: Equatable {
    public let sensors: [UUID]
    public let session: String?

    public init(sensors: [UUID], session: String?) {
        self.sensors = sensors
        self.session = session
    }

    /// Nothing held.
    public static let nothing = HeldRide(sensors: [], session: nil)
}

/// This launch as the web side is told it: `RideRestoration.relaunch`.
public struct Relaunch: Equatable {
    public let relaunched: Bool
    public let session: String?

    public init(relaunched: Bool, session: String?) {
        self.relaunched = relaunched
        self.session = session
    }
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

    /// The ride-data services the central discovers on each held sensor once
    /// it is connected: Heart Rate, Cycling Power, Cycling Speed and Cadence,
    /// and Fitness Machine.
    ///
    /// ⚠️ Why the central subscribes at all (the owner's device check of
    /// 2026-12-01 on #1763): a connection held with nothing pending is not
    /// enough. After a kill, iOS relaunched spike #3602's probe in under a
    /// second, and that probe's restoring central was SUBSCRIBED to Heart Rate
    /// Measurement. A central that only held connection requests was not
    /// relaunched in 90 s, because no event was due to it. The plugin's central
    /// has no restore identifier, so its subscriptions wake nothing. iOS
    /// relaunches the app to deliver this central's notifications.
    public static let rideDataServices: [CBUUID] = [
        CBUUID(string: "180D"), CBUUID(string: "1818"), CBUUID(string: "1816"), CBUUID(string: "1826"),
    ]

    /// The measurement characteristics the central subscribes to: Heart Rate
    /// Measurement, Cycling Power Measurement, CSC Measurement, and Indoor Bike
    /// Data. Notifications only. ⚠️ Never a control point: this central writes
    /// nothing to a trainer (CLAUDE.md §6, trainer control is a safety issue).
    public static let rideDataCharacteristics: [CBUUID] = [
        CBUUID(string: "2A37"), CBUUID(string: "2A63"), CBUUID(string: "2A5B"), CBUUID(string: "2AD2"),
    ]

    /// The characteristics among those a service offers that the central
    /// subscribes to now: each ride-data measurement, once, not already notifying.
    public static func characteristicsToSubscribe<Characteristic: SubscribableCharacteristic>(
        _ found: [Characteristic]
    ) -> [Characteristic] {
        let wanted = Set(rideDataCharacteristics)
        var seen = Set<CBUUID>()
        return found.filter {
            wanted.contains($0.uuid) && !$0.isNotifying && seen.insert($0.uuid).inserted
        }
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

    /// The hold that survives into this launch. A hold belongs to a ride (or a
    /// joined room) that was running when iOS ended the app, and iOS says so
    /// by relaunching it for this central (`launchOptions[.bluetoothCentrals]`).
    /// Any other launch (the rider opening the app, a force-quit and reopen, a
    /// crash restart) found the ride gone or recovered by the web side, which
    /// holds again when it continues one. Keeping the list would re-issue
    /// never-expiring connects to sensors no ride is using, for ever.
    public static func heldAtLaunch(held: HeldRide, launchCentrals: [String]) -> HeldRide {
        launchCentrals.contains(restoreIdentifier) ? held : .nothing
    }

    /// What this launch tells the web side, once: whether it is iOS bringing
    /// back a ride it ended (it relaunched the app for this central, and
    /// sensors were held when it did), and the recording that hold named.
    ///
    /// The owner's ruling of 2026-12-01 on #1763: only the ride iOS ended
    /// carries on with no press, so the web side continues the recovered ride
    /// with exactly this `session` and no other. A hold that named no
    /// recording (a joined room with no ride, or a file written before the
    /// hold carried one) answers no session, and nothing is carried on. Any
    /// other launch answers neither, and the ride is offered back as before.
    public static func relaunch(held: HeldRide, launchCentrals: [String]) -> Relaunch {
        guard !held.sensors.isEmpty, launchCentrals.contains(restoreIdentifier) else {
            return Relaunch(relaunched: false, session: nil)
        }
        return Relaunch(relaunched: true, session: held.session)
    }

    /// What this launch tells the web side once the hold has become `held`:
    /// the same relaunch while a hold still names the recording it named,
    /// and none once the hold is let go of or names another recording.
    ///
    /// ⚠️ #3630, the owner's device check of 2026-12-02: the answer is NOT
    /// spent by being read. iOS relaunched the app, the web side carried the
    /// ride on, and the rider who opened the app found it offered back, not
    /// recording. A web view in the background loses its content process,
    /// which Capacitor answers by loading the page again
    /// (`webViewWebContentProcessDidTerminate`), and a once-only answer told
    /// that second load the launch was not a relaunch. While the hold still
    /// names the recording, that recording is the ride in progress in this
    /// process, so every load of the web view carries it on. A ride the rider
    /// stops is let go of (`letRideSleep`), and one the rider starts or
    /// continues instead names another recording, so neither is carried on.
    public static func relaunch(_ relaunch: Relaunch, after held: HeldRide) -> Relaunch {
        guard relaunch.relaunched, !held.sensors.isEmpty, held.session == relaunch.session else {
            return Relaunch(relaunched: false, session: nil)
        }
        return relaunch
    }

    /// The longest recording id a hold keeps.
    public static let maximumSessionLength = 128

    /// The recording a hold names, from the bridge: a non-empty id of ASCII
    /// letters, digits and `-_.:`, at most `maximumSessionLength` long, or
    /// none. Anything else is none, so nothing the web side sends can break
    /// the line-a-field file the hold is kept in.
    public static func session(from value: Any?) -> String? {
        guard let text = value as? String, !text.isEmpty, text.count <= maximumSessionLength else {
            return nil
        }
        let punctuation = Set("-_.:".unicodeScalars)
        let allowed = text.unicodeScalars.allSatisfy { scalar in
            scalar.isASCII
                && (CharacterSet.alphanumerics.contains(scalar) || punctuation.contains(scalar))
        }
        return allowed ? text : nil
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

    /// The line that names a hold's recording, before its sensors. A UUID
    /// never starts with it, so a file written before the hold carried a
    /// recording reads as sensors and no recording.
    static let sessionLinePrefix = "session:"

    /// The hold as it is kept on disk: the recording it names on a first
    /// `session:` line, when it names one, then one sensor UUID a line.
    public static func encodeHeld(_ held: HeldRide) -> Data {
        let named = held.session.flatMap { session(from: $0) }.map { [sessionLinePrefix + $0] } ?? []
        return Data((named + held.sensors.map(\.uuidString)).joined(separator: "\n").utf8)
    }

    /// The hold read back. Missing or unreadable is nothing held; a line that
    /// is neither a sensor's UUID nor the recording's is dropped rather than
    /// failing the rest. A file with no `session:` line (one written before
    /// the hold carried its recording) names no recording, so a relaunch for
    /// it carries nothing on.
    public static func decodeHeld(_ data: Data?) -> HeldRide {
        guard let data, let text = String(data: data, encoding: .utf8) else { return .nothing }
        let lines = text.split(separator: "\n").map { String($0) }
        let named = lines.first { $0.hasPrefix(sessionLinePrefix) }
            .flatMap { session(from: String($0.dropFirst(sessionLinePrefix.count))) }
        return HeldRide(
            sensors: identifiers(from: lines.filter { !$0.hasPrefix(sessionLinePrefix) }),
            session: named)
    }
}
