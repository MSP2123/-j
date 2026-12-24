import SwiftUI

struct DetailView: View {
    let movie: Movie

    @EnvironmentObject private var library: Library
    @EnvironmentObject private var downloads: Downloads
    @AppStorage("playQuality") private var playQuality = Quality.p1080.rawValue
    @AppStorage("downloadQuality") private var downloadQuality = Quality.p720.rawValue
    @State private var options = TitleOptions()
    @State private var status: String?
    @State private var failed = false
    @State private var playable: Playable?

    private var busy: Bool { status != nil && !failed }
    private var saved: Download? {
        downloads.item(Download.key(movie, season: options.season, episode: options.episode))
    }

    var body: some View {
        List {
            Section {
                HStack(alignment: .top, spacing: 14) {
                    PosterCard(movie: movie).frame(width: 110)
                    VStack(alignment: .leading, spacing: 6) {
                        Text(movie.title).font(.title3.bold())
                        if let year = movie.year { Text(String(year)).foregroundStyle(.secondary) }
                        if let about = movie.description { Text(about).font(.footnote).foregroundStyle(.secondary) }
                    }
                }
            }

            Section {
                if !options.seasons.isEmpty {
                    Picker("Season", selection: seasonBinding) {
                        ForEach(options.seasonList, id: \.self) { Text("Season \($0)").tag($0) }
                    }
                    Picker("Episode", selection: $options.episode) {
                        ForEach(options.seasons[options.season] ?? [], id: \.self) { Text("Episode \($0)").tag($0) }
                    }
                }
                if !options.voices.isEmpty {
                    Picker("Voiceover", selection: $options.voice) {
                        ForEach(options.voices) { Text($0.name).tag($0.id) }
                    }
                }
                Picker("Play quality", selection: $playQuality) { qualityChoices }
                Picker("Download quality", selection: $downloadQuality) { qualityChoices }
                if options.voices.isEmpty && options.seasons.isEmpty {
                    Button("Load voiceovers and episodes") { lookUp(.p360) { _ in } }.disabled(busy)
                }
            }

            Section {
                Button { play() } label: { Label("Play", systemImage: "play.fill") }.disabled(busy)
                downloadRow
                if let status {
                    HStack(spacing: 10) {
                        if !failed { ProgressView() }
                        Text(status).font(.footnote).foregroundStyle(failed ? .red : .secondary)
                    }
                }
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { options = library.options[movie.id] ?? TitleOptions() }
        .fullScreenCover(item: $playable) { PlayerScreen(playable: $0) }
    }

    @ViewBuilder private var qualityChoices: some View {
        ForEach(Quality.allCases) { Text($0.label).tag($0.rawValue) }
    }

    private var seasonBinding: Binding<String> {
        Binding(get: { options.season }, set: {
            options.season = $0
            options.episode = options.seasons[$0]?.first ?? ""
        })
    }

    @ViewBuilder private var downloadRow: some View {
        if let saved, saved.state == .done {
            Label("Downloaded (\(saved.quality))", systemImage: "checkmark.circle.fill")
        } else if let saved, saved.state == .downloading {
            ProgressView(value: saved.progress) { Text("Downloading \(Int(saved.progress * 100))%") }
        } else {
            Button {
                lookUp(Quality(rawValue: downloadQuality) ?? .p720) { link in
                    try downloads.start(movie, link: link)
                }
            } label: { Label("Download", systemImage: "arrow.down.circle") }
            .disabled(busy)
        }
    }

    private func play() {
        // A saved copy plays straight away, with or without internet.
        if let saved, saved.state == .done, let url = saved.fileURL {
            playable = Playable(id: saved.id, url: url)
            return
        }
        lookUp(Quality(rawValue: playQuality) ?? .p1080) { link in
            let id = Download.key(movie, season: link.options.season, episode: link.options.episode)
            playable = Playable(id: id, url: link.url)
        }
    }

    private func lookUp(_ quality: Quality, then use: @escaping (StreamLink) throws -> Void) {
        status = "Getting your video…"
        failed = false
        Task {
            do {
                let link = try await API.stream(movie, quality: quality, options: options)
                options = link.options
                library.remember(link.options, for: movie)
                try use(link)
                status = nil
            } catch {
                status = error.localizedDescription
                failed = true
            }
        }
    }
}
