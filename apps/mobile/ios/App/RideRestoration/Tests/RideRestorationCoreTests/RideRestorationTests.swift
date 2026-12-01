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
        let held = [UUID(), UUID()]
        XCTAssertEqual(
            RideRestoration.heldAtLaunch(
                held: held, launchCentrals: [RideRestoration.restoreIdentifier]), held)
        XCTAssertEqual(RideRestoration.heldAtLaunch(held: held, launchCentrals: []), [])
        XCTAssertEqual(
            RideRestoration.heldAtLaunch(held: held, launchCentrals: ["another.central"]), [])
    }

    func testOnlyARelaunchForTheCentralWithARideHoldingSensorsIsOneForTheRide() {
        let held = [UUID()]
        let ours = [RideRestoration.restoreIdentifier]
        XCTAssertTrue(RideRestoration.relaunchedForRide(held: held, launchCentrals: ours))
        // The rider opening the app, after a crash or a force-quit.
        XCTAssertFalse(RideRestoration.relaunchedForRide(held: held, launchCentrals: []))
        XCTAssertFalse(RideRestoration.relaunchedForRide(held: held, launchCentrals: ["another.central"]))
        // A relaunch with no ride holding anything has no ride to carry on.
        XCTAssertFalse(RideRestoration.relaunchedForRide(held: [], launchCentrals: ours))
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
        let held = [UUID(), UUID()]
        XCTAssertEqual(RideRestoration.decodeHeld(RideRestoration.encodeHeld(held)), held)
        XCTAssertEqual(RideRestoration.decodeHeld(RideRestoration.encodeHeld([])), [])
        XCTAssertEqual(RideRestoration.decodeHeld(nil), [])
        XCTAssertEqual(RideRestoration.decodeHeld(Data([0xFF, 0xFE])), [])
        let damaged = Data("\(held[0].uuidString)\nnot-a-uuid\n".utf8)
        XCTAssertEqual(RideRestoration.decodeHeld(damaged), [held[0]])
    }

    func testTheRestoreIdentifierIsConstant() {
        XCTAssertEqual(RideRestoration.restoreIdentifier, "dev.openzigs.onyourleft.ride-restoration")
    }
}
