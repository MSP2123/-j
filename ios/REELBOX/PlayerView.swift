import SwiftUI
import AVKit

struct Playable: Identifiable {
    let id: String // also the key the position is saved under
    let url: URL
}

/// The system player, resuming where you stopped.
struct PlayerView: UIViewControllerRepresentable {
    let playable: Playable

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIViewController(context: Context) -> AVPlayerViewController {
        let player = AVPlayer(url: playable.url)
        let controller = AVPlayerViewController()
        controller.player = player
        controller.allowsPictureInPicturePlayback = true

        let key = "position-\(playable.id)"
        let saved = UserDefaults.standard.double(forKey: key)
        if saved > 5 { player.seek(to: CMTime(seconds: saved, preferredTimescale: 600)) }
        context.coordinator.player = player
        context.coordinator.observer = player.addPeriodicTimeObserver(
            forInterval: CMTime(seconds: 5, preferredTimescale: 600), queue: .main) { time in
            let duration = player.currentItem?.duration.seconds ?? 0
            guard time.seconds > 5, duration.isFinite, duration > 0 else { return }
            // Near the end counts as watched: start over next time.
            UserDefaults.standard.set(time.seconds > duration - 60 ? 0 : time.seconds, forKey: key)
        }
        player.play()
        return controller
    }

    func updateUIViewController(_ controller: AVPlayerViewController, context: Context) {}

    static func dismantleUIViewController(_ controller: AVPlayerViewController, coordinator: Coordinator) {
        controller.player?.pause()
        if let observer = coordinator.observer { coordinator.player?.removeTimeObserver(observer) }
    }

    final class Coordinator {
        var player: AVPlayer?
        var observer: Any?
    }
}

struct PlayerScreen: View {
    let playable: Playable
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ZStack(alignment: .topTrailing) {
            Color.black.ignoresSafeArea()
            PlayerView(playable: playable).ignoresSafeArea()
            Button { dismiss() } label: {
                Image(systemName: "xmark.circle.fill").font(.title).foregroundStyle(.white.opacity(0.8))
            }
            .padding(.top, 60)
            .padding(.trailing, 16)
            .accessibilityLabel("Закрыть плеер")
        }
    }
}
