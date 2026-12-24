import SwiftUI

struct DownloadsView: View {
    @EnvironmentObject private var downloads: Downloads
    @State private var playable: Playable?
    @State private var status: String?

    var body: some View {
        NavigationStack {
            List {
                if let status { Text(status).font(.footnote).foregroundStyle(.secondary) }
                ForEach(downloads.items) { item in
                    Button { tap(item) } label: {
                        HStack(spacing: 12) {
                            PosterImage(movie: item.movie).frame(width: 46)
                            row(item)
                        }
                    }
                    .buttonStyle(.plain)
                }
                .onDelete { offsets in
                    offsets.map { downloads.items[$0].id }.forEach(downloads.remove)
                }
            }
            .overlay {
                if downloads.items.isEmpty {
                    ContentUnavailableView("Нет загрузок", systemImage: "arrow.down.circle",
                                           description: Text("Скачанные фильмы и серии можно смотреть без интернета."))
                }
            }
            .navigationTitle("Загрузки")
            .fullScreenCover(item: $playable) { PlayerScreen(playable: $0) }
        }
    }

    private func row(_ item: Download) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(item.title).lineLimit(2)
            switch item.state {
            case .downloading:
                ProgressView(value: item.progress)
                Text("\(Int(item.progress * 100))% · нажмите для паузы").font(.caption).foregroundStyle(.secondary)
            case .paused:
                Text("Пауза на \(Int(item.progress * 100))% · нажмите, чтобы продолжить").font(.caption).foregroundStyle(.secondary)
            case .done:
                Text("\(item.quality) · \(size(item))").font(.caption).foregroundStyle(.secondary)
            case .failed:
                Text(item.error ?? "Ошибка. Нажмите, чтобы повторить.").font(.caption).foregroundStyle(.red)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
    }

    private func size(_ item: Download) -> String {
        let bytes = item.fileURL.flatMap { try? $0.resourceValues(forKeys: [.fileSizeKey]).fileSize } ?? 0
        return ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file)
    }

    private func tap(_ item: Download) {
        switch item.state {
        case .done:
            if let url = item.fileURL { playable = Playable(id: item.id, url: url) }
        case .downloading:
            downloads.pause(item.id)
        case .paused, .failed:
            if !downloads.resume(item.id) { restart(item) }
        }
    }

    /// Links expire, so starting over fetches a fresh one.
    private func restart(_ item: Download) {
        status = "Получаем новую ссылку…"
        Task {
            do {
                var options = TitleOptions()
                options.season = item.season
                options.episode = item.episode
                let height = item.quality.prefix { $0.isNumber }
                let link = try await API.stream(item.movie, quality: Quality(rawValue: String(height)) ?? .p720,
                                                options: options)
                try downloads.start(item.movie, link: link)
                status = nil
            } catch {
                status = error.localizedDescription
            }
        }
    }
}
