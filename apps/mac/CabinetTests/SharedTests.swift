import XCTest

final class ServerAddressTests: XCTestCase {
    func testNormalizeAddsHttpAndDropsPath() {
        XCTAssertEqual(ServerAddress.normalize("mac-mini:4747")?.absoluteString, "http://mac-mini:4747")
        XCTAssertEqual(ServerAddress.normalize("  192.168.1.20:4747/inbox?x=1#y ")?.absoluteString, "http://192.168.1.20:4747")
        XCTAssertEqual(ServerAddress.normalize("HTTPS://Cabinet.Example.ts.net/")?.absoluteString, "https://cabinet.example.ts.net")
    }

    func testNormalizeRejectsJunk() {
        XCTAssertNil(ServerAddress.normalize(""))
        XCTAssertNil(ServerAddress.normalize("   "))
        XCTAssertNil(ServerAddress.normalize("ftp://host"))
        XCTAssertNil(ServerAddress.normalize("http://"))
    }

    func testSameOriginUsesDefaultPorts() {
        let a = URL(string: "http://localhost:4747/item/1")!
        XCTAssertTrue(ServerAddress.isSameOrigin(a, URL(string: "http://LOCALHOST:4747")!))
        XCTAssertFalse(ServerAddress.isSameOrigin(a, URL(string: "http://localhost:4748")!))
        XCTAssertFalse(ServerAddress.isSameOrigin(a, URL(string: "https://localhost:4747")!))
        XCTAssertTrue(ServerAddress.isSameOrigin(URL(string: "https://x.dev")!, URL(string: "https://x.dev:443/a")!))
    }

    func testOriginAndDisplay() {
        let url = URL(string: "http://Mac.local:4747/x")!
        XCTAssertEqual(ServerAddress.originString(url), "http://mac.local:4747")
        XCTAssertEqual(ServerAddress.displayName(URL(string: "https://x.dev")!), "x.dev")
    }
}

final class LinkPolicyTests: XCTestCase {
    let server = URL(string: "http://localhost:4747")!

    func testServerPagesStayInApp() {
        XCTAssertEqual(LinkPolicy.decide(url: URL(string: "http://localhost:4747/item/abc")!, server: server, isMainFrame: true), .allow)
        XCTAssertEqual(LinkPolicy.decide(url: URL(string: "about:blank")!, server: server, isMainFrame: true), .allow)
    }

    func testOutsideLinksOpenInBrowser() {
        XCTAssertEqual(LinkPolicy.decide(url: URL(string: "https://example.com/a")!, server: server, isMainFrame: true), .openExternally)
        XCTAssertEqual(LinkPolicy.decide(url: URL(string: "http://localhost:5000/")!, server: server, isMainFrame: true), .openExternally)
        XCTAssertEqual(LinkPolicy.decide(url: URL(string: "mailto:me@example.com")!, server: server, isMainFrame: false), .openExternally)
    }

    func testEmbedsLoadInPlace() {
        XCTAssertEqual(LinkPolicy.decide(url: URL(string: "https://www.youtube-nocookie.com/embed/x")!, server: server, isMainFrame: false), .allow)
    }
}

final class HealthProbeTests: XCTestCase {
    private func response(_ status: Int) -> HTTPURLResponse {
        HTTPURLResponse(url: URL(string: "http://localhost:4747/api/health")!, statusCode: status, httpVersion: nil, headerFields: nil)!
    }

    func testHealthURL() {
        XCTAssertEqual(HealthProbe.healthURL(for: URL(string: "http://localhost:4747")!).absoluteString, "http://localhost:4747/api/health")
    }

    func testRecognisesCabinet() {
        let data = Data(#"{"ok":true,"version":"0.1.0"}"#.utf8)
        XCTAssertEqual(HealthProbe.interpret(data: data, response: response(200)), .cabinet(version: "0.1.0"))
    }

    func testRejectsOtherServers() {
        XCTAssertFalse(HealthProbe.interpret(data: Data("<html>".utf8), response: response(200)).isCabinet)
        XCTAssertFalse(HealthProbe.interpret(data: Data(#"{"ok":true}"#.utf8), response: response(404)).isCabinet)
    }
}

final class WebCommandTests: XCTestCase {
    func testScriptsUseBridgeThenFallback() {
        for command in WebCommand.allCases {
            XCTAssertTrue(command.script.contains("bridge.command('\(command.rawValue)')"))
        }
        XCTAssertTrue(WebCommand.closeTab.script.contains("if (bridge.command('close-tab') === true) return true;"))
        XCTAssertTrue(WebCommand.today.script.contains("if (bridge.command('today') === true) return true;"))
        XCTAssertTrue(WebCommand.today.script.contains("'/today'"))
        XCTAssertTrue(WebCommand.newNote.script.contains("'/notes?new=1'"))
        XCTAssertTrue(WebCommand.palette.script.contains("metaKey: true"))
        XCTAssertTrue(WebCommand.settings.script.contains("'/settings'"))
        XCTAssertTrue(WebCommand.search.script.contains("'/search'"))
    }
}

final class StoreTests: XCTestCase {
    func testServerStoreRoundTrip() throws {
        let suite = "CabinetTests.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let store = ServerStore(defaults: defaults)
        XCTAssertNil(store.serverURL)
        store.serverURL = URL(string: "http://Mac.local:4747/inbox")
        XCTAssertEqual(store.serverURL?.absoluteString, "http://mac.local:4747")
        store.serverURL = nil
        XCTAssertNil(store.serverURL)
    }

    func testDeviceTokenRoundTrip() throws {
        let store = DeviceTokenStore(service: "io.github.latrael.CabinetTests.\(UUID().uuidString)")
        let server = URL(string: "http://localhost:4747")!
        do {
            try store.setToken("  first-token \n", for: server)
        } catch DeviceTokenStore.KeychainError.status(let status) {
            throw XCTSkip("Keychain unavailable here (OSStatus \(status))")
        }
        defer { try? store.removeToken(for: server) }
        XCTAssertEqual(store.token(for: server), "first-token")
        try store.setToken("second", for: server)
        XCTAssertEqual(store.token(for: URL(string: "http://LOCALHOST:4747/x")!), "second")
        XCTAssertNil(store.token(for: URL(string: "http://localhost:4748")!))
        try store.removeToken(for: server)
        XCTAssertNil(store.token(for: server))
    }
}
