// SPDX-License-Identifier: AGPL-3.0-or-later

// #1763: the restoration decisions over synthetic input. CoreBluetooth cannot
// connect in a simulator, so nothing here needs a live central manager.

import CoreBluetooth
import XCTest

@testable import RideRestorationCore

private final class FakePeripheral: RestorablePeripheral {
    let identifier: UUID
    init(_ identifier: UUID = UUID()) { self.identifier = identifier }
}

private final class FakeCharacteristic: SubscribableCharacteristic {
    let uuid: CBUUID
    let isNotifying: Bool
    init(_ uuid: String, notifying: Bool = false) {
        self.uuid = CBUUID(string: uuid)
        self.isNotifying = notifying
    }
}

final class RideRestorationTests: XCTestCase {
    func testASyntheticDictionaryHoldingTwoPeripheralsReAdoptsBoth() {
        let strap = FakePeripheral()
        let trainer = FakePeripheral()
        let state: [String: Any] = [CBCentralManagerRestoredStatePeripheralsKey: [strap, trainer]]
        let adopted = RideRestoration.peripheralsToAdopt(from: state, as: FakePeripheral.self)
        XCTAssertEqual(adopted.map(\.identifier), [strap.identifier, trainer.identifier])
        // The same objects, not copies: the app keeps these to hold the links.
        XCTAssertTrue(adopted.first === strap)
        XCTAssertTrue(adopted.last === trainer)
    }

    func testAnEmptyDictionaryAdoptsNone() {
        XCTAssertTrue(RideRestoration.peripheralsToAdopt(from: [:], as: FakePeripheral.self).isEmpty)
        let empty: [String: Any] = [CBCentralManagerRestoredStatePeripheralsKey: [Any]()]
        XCTAssertTrue(RideRestoration.peripheralsToAdopt(from: empty, as: FakePeripheral.self).isEmpty)
    }

    func testAMalformedDictionaryAdoptsNoneAndSkipsWhatIsNotAPeripheral() {
        let wrongType: [String: Any] = [CBCentralManagerRestoredStatePeripheralsKey: "not a list"]
        XCTAssertTrue(RideRestoration.peripheralsToAdopt(from: wrongType, as: FakePeripheral.self).isEmpty)
        let strap = FakePeripheral()
        let mixed: [String: Any] = [CBCentralManagerRestoredStatePeripheralsKey: [7, strap, "x"]]
        XCTAssertEqual(
            RideRestoration.peripheralsToAdopt(from: mixed, as: FakePeripheral.self).map(\.identifier),
            [strap.identifier])
    }

    func testTheSamePeripheralTwiceIsAdoptedOnce() {
        let strap = FakePeripheral()
        let state: [String: Any] = [CBCentralManagerRestoredStatePeripheralsKey: [strap, strap]]
        XCTAssertEqual(RideRestoration.peripheralsToAdopt(from: state, as: FakePeripheral.self).count, 1)
    }

    func testIdentifiersFromTheBridgeKeepUUIDsOnceAndDropTheRest() {
        let a = UUID()
        let b = UUID()
        XCTAssertEqual(
            RideRestoration.identifiers(from: [a.uuidString, 3, "AA:BB:CC", b.uuidString, a.uuidString]),
            [a, b])
        XCTAssertEqual(RideRestoration.identifiers(from: []), [])
    }

    func testThePlanConnectsWhatIsHeldAndNotAdoptedAndCancelsWhatIsNoLongerHeld() {
        let kept = UUID()
        let new = UUID()
        let dropped = UUID()
        XCTAssertEqual(
            RideRestoration.plan(held: [kept, new], adopted: [dropped, kept]),
            RestorationPlan(connect: [new], cancel: [dropped]))
        XCTAssertEqual(
            RideRestoration.plan(held: [], adopted: [kept]), RestorationPlan(connect: [], cancel: [kept]))
        XCTAssertEqual(
            RideRestoration.plan(held: [kept], adopted: []), RestorationPlan(connect: [kept], cancel: []))
    }

    func testTheCentralStartsAtLaunchOnlyForAHeldRideOrItsOwnRelaunch() {
        XCTAssertFalse(RideRestoration.startsAtLaunch(held: [], launchCentrals: []))
        XCTAssertFalse(RideRestoration.startsAtLaunch(held: [], launchCentrals: ["another.central"]))
        XCTAssertTrue(RideRestoration.startsAtLaunch(held: [UUID()], launchCentrals: []))
        XCTAssertTrue(
            RideRestoration.startsAtLaunch(held: [], launchCentrals: [RideRestoration.restoreIdentifier]))
    }

    func testAHoldSurvivesALaunchOnlyWhenIOSRelaunchedTheAppForTheCentral() {
        let held = HeldRide(sensors: [UUID(), UUID()], session: "ride-1")
        XCTAssertEqual(
            RideRestoration.heldAtLaunch(
                held: held, launchCentrals: [RideRestoration.restoreIdentifier]), held)
        XCTAssertEqual(RideRestoration.heldAtLaunch(held: held, launchCentrals: []), .nothing)
        XCTAssertEqual(
            RideRestoration.heldAtLaunch(held: held, launchCentrals: ["another.central"]), .nothing)
    }

    func testOnlyARelaunchForTheCentralWithARideHoldingSensorsIsOneForTheRide() {
        let held = HeldRide(sensors: [UUID()], session: "ride-1")
        let ours = [RideRestoration.restoreIdentifier]
        XCTAssertEqual(
            RideRestoration.relaunch(held: held, launchCentrals: ours),
            Relaunch(relaunched: true, session: "ride-1"))
        let notOne = Relaunch(relaunched: false, session: nil)
        // The rider opening the app, after a crash or a force-quit: neither
        // a relaunch nor a recording, even with one on disk.
        XCTAssertEqual(RideRestoration.relaunch(held: held, launchCentrals: []), notOne)
        XCTAssertEqual(RideRestoration.relaunch(held: held, launchCentrals: ["another.central"]), notOne)
        // A relaunch with no ride holding anything has no ride to carry on.
        XCTAssertEqual(
            RideRestoration.relaunch(held: HeldRide(sensors: [], session: "ride-1"), launchCentrals: ours),
            notOne)
    }

    func testARelaunchForARoomsHoldNamesNoRecording() {
        // A joined room with no ride holds the sensors and names no recording,
        // so the web side carries no ride on.
        let room = HeldRide(sensors: [UUID()], session: nil)
        XCTAssertEqual(
            RideRestoration.relaunch(held: room, launchCentrals: [RideRestoration.restoreIdentifier]),
            Relaunch(relaunched: true, session: nil))
    }

    func testARelaunchIsToldToEveryLoadOfTheWebViewWhileTheHoldNamesItsRecording() {
        // #3630: the web side carried the ride on and held again for it; the
        // web view then loaded again in the same process, and must be told
        // the same relaunch, or the ride is offered back rather than going on.
        let relaunch = Relaunch(relaunched: true, session: "ride-1")
        let strap = UUID()
        XCTAssertEqual(
            RideRestoration.relaunch(relaunch, after: HeldRide(sensors: [strap], session: "ride-1")),
            relaunch)
        // The rider forgot one of two sensors mid-ride: held again, same ride.
        XCTAssertEqual(
            RideRestoration.relaunch(
                relaunch, after: HeldRide(sensors: [strap, UUID()], session: "ride-1")),
            relaunch)
    }

    func testARelaunchEndsWhenTheHoldIsLetGoOrNamesAnotherRecording() {
        let relaunch = Relaunch(relaunched: true, session: "ride-1")
        let notOne = Relaunch(relaunched: false, session: nil)
        // The ride was stopped (or saved, discarded, erased): let go of.
        XCTAssertEqual(RideRestoration.relaunch(relaunch, after: .nothing), notOne)
        // A ride the rider started, or another one continued, instead.
        XCTAssertEqual(
            RideRestoration.relaunch(relaunch, after: HeldRide(sensors: [UUID()], session: "ride-2")),
            notOne)
        // A joined room with no ride, which names no recording.
        XCTAssertEqual(
            RideRestoration.relaunch(relaunch, after: HeldRide(sensors: [UUID()], session: nil)),
            notOne)
        // A hold of no sensors holds nothing.
        XCTAssertEqual(
            RideRestoration.relaunch(relaunch, after: HeldRide(sensors: [], session: "ride-1")),
            notOne)
        // And a launch that was never a relaunch never becomes one.
        XCTAssertEqual(
            RideRestoration.relaunch(notOne, after: HeldRide(sensors: [UUID()], session: nil)),
            notOne)
    }

    func testTheHoldAndItsRecordingRoundTripThroughTheFile() {
        let held = HeldRide(sensors: [UUID(), UUID()], session: "3f2a9c1e-7b4d-4e0a-9c2b-1d5e6f7a8b9c")
        XCTAssertEqual(RideRestoration.decodeHeld(RideRestoration.encodeHeld(held)), held)
        let room = HeldRide(sensors: [UUID()], session: nil)
        XCTAssertEqual(RideRestoration.decodeHeld(RideRestoration.encodeHeld(room)), room)
        // And it is the relaunch's answer after the kill.
        let read = RideRestoration.decodeHeld(RideRestoration.encodeHeld(held))
        XCTAssertEqual(
            RideRestoration.relaunch(held: read, launchCentrals: [RideRestoration.restoreIdentifier]).session,
            held.session)
    }

    func testAFileWrittenBeforeTheHoldNamedItsRecordingCarriesNoRideOn() {
        // The format of 2fa4b125a: one UUID a line, no recording.
        let sensors = [UUID(), UUID()]
        let old = Data(sensors.map(\.uuidString).joined(separator: "\n").utf8)
        let read = RideRestoration.decodeHeld(old)
        XCTAssertEqual(read, HeldRide(sensors: sensors, session: nil))
        XCTAssertEqual(
            RideRestoration.relaunch(held: read, launchCentrals: [RideRestoration.restoreIdentifier]),
            Relaunch(relaunched: true, session: nil))
    }

    func testOnlyARecordingIdIsKeptAsTheHoldsRecording() {
        XCTAssertEqual(RideRestoration.session(from: "ride-1"), "ride-1")
        XCTAssertEqual(RideRestoration.session(from: "a.b_c:d-1"), "a.b_c:d-1")
        XCTAssertNil(RideRestoration.session(from: nil))
        XCTAssertNil(RideRestoration.session(from: ""))
        XCTAssertNil(RideRestoration.session(from: 7))
        // A line break would forge a line of the file.
        XCTAssertNil(RideRestoration.session(from: "ride-1\n\(UUID().uuidString)"))
        XCTAssertNil(RideRestoration.session(from: "ride 1"))
        XCTAssertNil(RideRestoration.session(from: "rídé"))
        XCTAssertNil(
            RideRestoration.session(from: String(repeating: "a", count: RideRestoration.maximumSessionLength + 1)))
        XCTAssertNotNil(
            RideRestoration.session(from: String(repeating: "a", count: RideRestoration.maximumSessionLength)))
        // And one that is not is never written: the file names no recording.
        let forged = HeldRide(sensors: [UUID()], session: "x\nsession:other")
        XCTAssertNil(RideRestoration.decodeHeld(RideRestoration.encodeHeld(forged)).session)
    }

    func testAFailedConnectIsAskedAgainAfterADoublingWaitWithACeiling() {
        XCTAssertEqual(RideRestoration.retryDelay(afterFailures: 1), 1)
        XCTAssertEqual(RideRestoration.retryDelay(afterFailures: 2), 2)
        XCTAssertEqual(RideRestoration.retryDelay(afterFailures: 3), 4)
        XCTAssertEqual(RideRestoration.retryDelay(afterFailures: 6), 32)
        XCTAssertEqual(RideRestoration.retryDelay(afterFailures: 7), RideRestoration.longestRetryDelay)
        XCTAssertEqual(RideRestoration.retryDelay(afterFailures: 1_000), RideRestoration.longestRetryDelay)
        // Never no wait at all, which is the tight loop.
        XCTAssertGreaterThan(RideRestoration.retryDelay(afterFailures: 0), 0)
    }

    func testASensorWaitingOutABackOffIsNotAskedAgainUntilItsWaitIsOver() {
        let waiting = UUID()
        let dropped = UUID()
        XCTAssertEqual(
            RideRestoration.connectNow(disconnected: [waiting, dropped], waiting: [waiting]), [dropped])
        XCTAssertEqual(RideRestoration.connectNow(disconnected: [waiting], waiting: []), [waiting])
    }

    func testASensorTheRiderForgetsMidRideIsCancelledAndNeverAskedForAgain() {
        // The web side holds again with the list the rider left (#1763's review):
        // the forgotten one is cancelled, and nothing asks to connect it.
        let strap = UUID()
        let forgotten = UUID()
        let plan = RideRestoration.plan(held: [strap], adopted: [strap, forgotten])
        XCTAssertEqual(plan.cancel, [forgotten])
        XCTAssertFalse(plan.connect.contains(forgotten))
    }

    func testTheHeldListRoundTripsAndAMissingOrDamagedFileHoldsNothingItCannotRead() {
        let held = HeldRide(sensors: [UUID(), UUID()], session: nil)
        XCTAssertEqual(RideRestoration.decodeHeld(RideRestoration.encodeHeld(held)), held)
        XCTAssertEqual(RideRestoration.decodeHeld(RideRestoration.encodeHeld(.nothing)), .nothing)
        XCTAssertEqual(RideRestoration.decodeHeld(nil), .nothing)
        XCTAssertEqual(RideRestoration.decodeHeld(Data([0xFF, 0xFE])), .nothing)
        let damaged = Data("\(held.sensors[0].uuidString)\nnot-a-uuid\n".utf8)
        XCTAssertEqual(RideRestoration.decodeHeld(damaged).sensors, [held.sensors[0]])
    }

    func testTheCentralSubscribesToEachHeldSensorsRideDataSoIOSHasAnEventToRelaunchFor() {
        // The owner's device check of 2026-12-01: a held connection with no
        // subscription was not relaunched; spike #3602's subscribed one was.
        let heartRate = FakeCharacteristic("2A37")
        let bodySensorLocation = FakeCharacteristic("2A38")
        XCTAssertEqual(
            RideRestoration.characteristicsToSubscribe([bodySensorLocation, heartRate]).map(\.uuid),
            [heartRate.uuid])
        // A trainer: Indoor Bike Data, and Cycling Power Measurement.
        let indoorBikeData = FakeCharacteristic("2AD2")
        let power = FakeCharacteristic("2A63")
        let cadence = FakeCharacteristic("2A5B")
        XCTAssertEqual(
            RideRestoration.characteristicsToSubscribe([indoorBikeData, power, cadence]).map(\.uuid),
            [indoorBikeData.uuid, power.uuid, cadence.uuid])
        // Each one's service is discovered.
        for service in ["180D", "1818", "1816", "1826"] {
            XCTAssertTrue(RideRestoration.rideDataServices.contains(CBUUID(string: service)))
        }
    }

    func testTheCentralNeverSubscribesToAControlPointOrTwice() {
        // FTMS Control Point, Cycling Power Control Point, SC Control Point:
        // this central writes nothing to a trainer (CLAUDE.md §6).
        let controlPoints = ["2AD9", "2A66", "2A55"].map { FakeCharacteristic($0) }
        XCTAssertTrue(RideRestoration.characteristicsToSubscribe(controlPoints).isEmpty)
        for uuid in controlPoints.map(\.uuid) {
            XCTAssertFalse(RideRestoration.rideDataCharacteristics.contains(uuid))
        }
        // Already notifying, or listed twice: asked once, or not at all.
        let notifying = FakeCharacteristic("2A37", notifying: true)
        XCTAssertTrue(RideRestoration.characteristicsToSubscribe([notifying]).isEmpty)
        let twice = FakeCharacteristic("2A63")
        XCTAssertEqual(RideRestoration.characteristicsToSubscribe([twice, twice]).count, 1)
    }

    func testTheRestoreIdentifierIsConstant() {
        XCTAssertEqual(RideRestoration.restoreIdentifier, "dev.openzigs.onyourleft.ride-restoration")
    }
}
