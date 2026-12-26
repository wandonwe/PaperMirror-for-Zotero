import XCTest

/// Design review only: walks through the app and photographs it. Nothing is asserted.
final class TourTests: XCTestCase {
    let app = XCUIApplication()
    var out: String { ProcessInfo.processInfo.environment["TOUR_OUT"] ?? "/tmp/tour" }
    var tag: String { ProcessInfo.processInfo.environment["TOUR_TAG"] ?? "phone" }
    override func setUp() { continueAfterFailure = true }

    /// Waits until the paper is open and says how long it took.
    func opened(_ name: String, then more: Double = 9) {
        let t = Date(); let b = app.descendants(matching: .any)["viewToggle"].firstMatch
        while Date().timeIntervalSince(t) < 150, !(b.exists && b.isEnabled) { Thread.sleep(forTimeInterval: 0.5) }
        print("TOUR opened \(tag) \(name) \(b.isEnabled) \(Int(Date().timeIntervalSince(t)))s")
        Thread.sleep(forTimeInterval: more)
    }
    func shot(_ name: String, _ wait: Double = 1.5) {
        Thread.sleep(forTimeInterval: wait)
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: "\(out)/\(tag)-\(name).png"))
    }
    func conf(_ model: String, provider: String = "ollama") -> String {
        let prefs: [String: Any] = ["provider": provider, "providerProfiles": "{\"ollama\":{\"apiBaseUrl\":\"http://127.0.0.1:8799\",\"model\":\"\(model)\"}}", "sourceLanguage": "en", "targetLanguage": "zh-CN"]
        return String(decoding: try! JSONSerialization.data(withJSONObject: ["prefs": prefs]), as: UTF8.self)
    }
    func go(_ args: [String], lang: String = "zh-Hans", wait: Double = 5) {
        app.terminate()
        app.launchArguments = ["-AppleLanguages", "(\(lang))"] + args
        app.launch()
        Thread.sleep(forTimeInterval: wait)
    }
    func tap(_ id: String) { let e = app.descendants(matching: .any)[id].firstMatch; if e.waitForExistence(timeout: 6), e.isHittable { e.tap() } else { print("TOUR missing \(id)") } }
    func tapText(_ s: String) { let e = app.buttons[s].firstMatch; if e.waitForExistence(timeout: 4) { e.tap() } else { print("TOUR missing text \(s)") } }
    func at(_ x: Double, _ y: Double) -> XCUICoordinate { app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y)) }
    let paper = "arxiv.pdf"

    func test0Empty() { go([]); shot("empty"); tap("libraryMenu"); shot("empty-settings") }

    func test1Errors() {
        go(["-PMOpen", paper, "-PMConfigure", conf("m", provider: "openai")], wait: 9); shot("reader-untranslated")
        go(["-PMOpen", "plos.pdf"], wait: 1); for i in 0..<4 { shot("opening\(i)", 0.6) }
        tap("translateButton"); shot("nokey", 5)
        go(["-PMOpen", paper, "-PMConfigure", conf("busy"), "-PMTranslate", "1"], wait: 14); shot("busy")
        go(["-PMOpen", paper, "-PMConfigure", conf("slow"), "-PMTranslate", "1"], wait: 9); shot("translating")
    }

    func test2Reading() {
        go(["-PMOpen", paper, "-PMConfigure", conf("good"), "-PMTranslate", "1"], wait: 16); shot("p1")
        at(0.5, 0.75).press(forDuration: 0.05, thenDragTo: at(0.5, 0.25)); shot("scrolled", 5)
        at(0.5, 0.75).press(forDuration: 0.05, thenDragTo: at(0.5, 0.15)); shot("scrolled2", 6)
        go(["-PMOpen", "plos.pdf", "-PMTranslate", "1"], wait: 16); shot("plos")
        at(0.75, 0.5).tap(); shot("block-small", 3)
        for i in 0..<3 where !app.buttons["explainButton"].exists { at([0.5, 0.8, 0.5][i], [0.4, 0.4, 0.6][i]).tap(); Thread.sleep(forTimeInterval: 2) }; shot("failed-card")
        let grab = at(0.5, 0.71); grab.press(forDuration: 0.05, thenDragTo: at(0.5, 0.35)); shot("block-medium", 2)
        tap("explainButton"); shot("explain", 4)
        tapText("完成"); Thread.sleep(forTimeInterval: 1)
        tap("originalToggle"); shot("original", 2); tap("originalToggle")
        tap("pageIndicator"); shot("slider"); tap("pageIndicator")
        tap("lookButton"); shot("look"); at(0.5, 0.2).tap(); Thread.sleep(forTimeInterval: 1)
        at(0.5, 0.75).press(forDuration: 0.05, thenDragTo: at(0.5, 0.95)); Thread.sleep(forTimeInterval: 1)
        tap("contentsButton"); shot("contents", 3); tapText("页面"); shot("pages", 3); tapText("关闭")
        tapText("更多"); shot("readermenu")
    }

    func test3Library() {
        go([]); shot("library", 3)
        tap("librarySort"); shot("sort"); at(0.5, 0.95).tap(); Thread.sleep(forTimeInterval: 1)
        app.buttons["paperCard"].firstMatch.press(forDuration: 1.2); shot("context"); at(0.5, 0.06).tap(); Thread.sleep(forTimeInterval: 1)
        let s = app.searchFields.firstMatch; if s.waitForExistence(timeout: 3) { s.tap(); s.typeText("attention"); shot("search"); s.typeText("zzz"); shot("search-none") }
        go(["-PMDetails", "plos.pdf"]); shot("details", 3)
        go([], lang: "en"); shot("library-en"); go([], lang: "zh-Hant"); shot("library-hant")
        go(["-PMSettings"], lang: "en"); shot("settings-en")
    }

    func test4Again() { // run in another appearance or size
        go(["-PMOpen", "plos.pdf", "-PMConfigure", conf("good"), "-PMTranslate", "1"], wait: 16); shot("again-reader")
        at(0.75, 0.45).tap(); shot("again-block", 3)
        go([]); shot("again-library", 3)
        go(["-PMSettings"]); shot("again-settings", 2)
    }

    let text = ["-PaperMirror.readingView", "text"]
    func test6Text() {
        go(["-PMOpen", "plos.pdf", "-PMConfigure", conf("good"), "-PMTranslate", "1"], wait: 1); opened("cold"); shot("page")
        go(["-PMOpen", "plos.pdf", "-PMConfigure", conf("good"), "-PMTranslate", "1"], wait: 1); opened("again")
        tap("viewToggle"); shot("text", 4)
        at(0.5, 0.5).tap(); shot("unfolded", 2)
        at(0.5, 0.8).press(forDuration: 0.05, thenDragTo: at(0.5, 0.2)); shot("reading", 3)
        at(0.5, 0.8).press(forDuration: 0.05, thenDragTo: at(0.5, 0.05)); shot("reading2", 3)
        at(0.5, 0.3).press(forDuration: 0.05, thenDragTo: at(0.5, 0.5)); shot("bars", 2)
        tap("lookButton"); shot("look", 2); at(0.5, 0.15).tap(); Thread.sleep(forTimeInterval: 1)
        tap("viewToggle"); shot("back", 4)
        go(["-PMOpen", paper, "-PMConfigure", conf("good"), "-PMTranslate", "1"] + text, wait: 1); opened("arxiv")
        tap("contentsButton"); Thread.sleep(forTimeInterval: 3); shot("contents")
        let e = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Model Architecture'")).firstMatch
        if e.waitForExistence(timeout: 5) { e.tap() } else { print("TOUR missing section") }
        shot("jumped", 6)
        at(0.5, 0.8).press(forDuration: 0.05, thenDragTo: at(0.5, 0.05)); shot("figure", 4)
    }
    func test8TextLand() {
        XCUIDevice.shared.orientation = .landscapeLeft
        for i in 0..<3 { go(["-PMOpen", "plos.pdf", "-PMConfigure", conf("good"), "-PMTranslate", "1"] + text, wait: 1); opened("land\(i)", then: 5) }
        shot("text", 6)
        XCUIDevice.shared.orientation = .portrait; shot("turned", 5)
    }

    func test5Landscape() {
        XCUIDevice.shared.orientation = .landscapeLeft
        go(["-PMOpen", paper, "-PMConfigure", conf("good"), "-PMTranslate", "1"], wait: 16); shot("land-reader")
        tap("contentsButton"); shot("land-contents", 3); tapText("关闭")
        go([]); shot("land-library", 3)
        XCUIDevice.shared.orientation = .portrait
    }
}
