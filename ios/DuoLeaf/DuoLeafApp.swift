// TRACE 6.0 (iOS M2a): app entry. PDFs arrive from the Files app (import
// button) or from "Open in DuoLeaf" in the share sheet (onOpenURL).
import SwiftUI

@main
struct DuoLeafApp: App {
    @StateObject private var store: DocumentStore
    @StateObject private var sync: LibrarySync
    @Environment(\.scenePhase) private var scenePhase

    init() {
        FormerName.takeOver()
        let store = DocumentStore()
        _store = StateObject(wrappedValue: store)
        _sync = StateObject(wrappedValue: LibrarySync(store: store))
    }

    var body: some Scene {
        WindowGroup {
            // M5c: one library per window; "Open in" is handled by the window it comes to (LibraryView).
            LibraryView()
                .environmentObject(store)
                .environmentObject(sync)
        }
        .onChange(of: scenePhase) { phase in
            if phase == .active { sync.soon(0) }
            if phase == .background { sync.leaving() }
        }
    }
}
