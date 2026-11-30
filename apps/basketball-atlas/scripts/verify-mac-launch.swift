import AppKit
import CoreGraphics

guard CommandLine.arguments.count == 2 else {
    print("Usage: swift scripts/verify-mac-launch.swift <Basketball Atlas.app>")
    exit(2)
}

let bundle = URL(fileURLWithPath: CommandLine.arguments[1]).resolvingSymlinksInPath()
let launcher = Process()
launcher.executableURL = URL(fileURLWithPath: "/usr/bin/open")
launcher.arguments = ["-a", bundle.path]
try launcher.run()
launcher.waitUntilExit()
guard launcher.terminationStatus == 0 else { exit(launcher.terminationStatus) }

let deadline = ProcessInfo.processInfo.systemUptime + 10
while ProcessInfo.processInfo.systemUptime < deadline {
    let processes = Set(NSWorkspace.shared.runningApplications.filter {
        $0.bundleURL?.resolvingSymlinksInPath().path == bundle.path
    }.map(\.processIdentifier))
    let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
        as? [[String: Any]] ?? []
    if windows.contains(where: { window in
        guard let pid = window[kCGWindowOwnerPID as String] as? Int32 else { return false }
        return processes.contains(pid) && window[kCGWindowLayer as String] as? Int == 0
    }) {
        print("PASS: visible Basketball Atlas window")
        exit(0)
    }
    Thread.sleep(forTimeInterval: 0.25)
}

print("FAIL: macOS accepted the launch, but no Basketball Atlas window appeared")
exit(1)
