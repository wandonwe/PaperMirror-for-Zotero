// TRACE 6.0 (iOS M2a): app entry. PDFs arrive from the Files app (import
// button) or from "Open in PaperMirror" in the share sheet (onOpenURL).
import SwiftUI

@main
struct PaperMirrorApp: App {
    @StateObject private var store = DocumentStore()

    var body: some Scene {
        WindowGroup {
            LibraryView()
                .environmentObject(store)
                .onOpenURL { url in store.open(importing: url) }
        }
    }
}
