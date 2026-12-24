import SwiftUI
import AVFoundation

@main
struct ReelboxApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @StateObject private var library = Library()
    @StateObject private var downloads = Downloads.shared

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(library)
                .environmentObject(downloads)
                .preferredColorScheme(.dark)
                .tint(Color(red: 0.9, green: 0.04, blue: 0.08))
        }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
        _ = Downloads.shared // reconnect to downloads that ran while the app was closed
        return true
    }

    func application(_ application: UIApplication, handleEventsForBackgroundURLSession identifier: String,
                     completionHandler: @escaping () -> Void) {
        Downloads.shared.backgroundCompletion = completionHandler
    }
}

struct RootView: View {
    var body: some View {
        TabView {
            LibraryView().tabItem { Label("Библиотека", systemImage: "film") }
            DownloadsView().tabItem { Label("Загрузки", systemImage: "arrow.down.circle") }
            AccountView().tabItem { Label("Аккаунт", systemImage: "person.circle") }
        }
    }
}
