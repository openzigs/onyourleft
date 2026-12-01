// swift-tools-version: 5.9
// SPDX-License-Identifier: AGPL-3.0-or-later

// The pure half of CoreBluetooth state restoration (#1763): what to re-adopt
// from `willRestoreState`'s dictionary, which held sensors still need a
// connect request, and the held list as it is kept on disk. No live central
// manager is touched here, so the simulator can test all of it; CoreBluetooth
// cannot connect in a simulator. The app links this package
// (`App.xcodeproj`), and `RideRestorationCentral.swift` in the app target is
// the half that holds the manager.
//
// Tested by `xcodebuild test` on an iOS simulator in the `ios` shard of
// `rules.yml` (`tools/ios-ci.mjs swift-tests`).

import PackageDescription

let package = Package(
    name: "RideRestoration",
    platforms: [.iOS(.v17)],
    products: [
        .library(name: "RideRestorationCore", targets: ["RideRestorationCore"])
    ],
    targets: [
        .target(name: "RideRestorationCore"),
        .testTarget(name: "RideRestorationCoreTests", dependencies: ["RideRestorationCore"]),
    ]
)
