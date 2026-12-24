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
    @State private var loadingOptions = false
    @State private var optionsError: String?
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
                    Picker("Сезон", selection: seasonBinding) {
                        ForEach(options.seasonList, id: \.self) { Text("Сезон \($0)").tag($0) }
                    }
                    Picker("Серия", selection: $options.episode) {
                        ForEach(options.seasons[options.season] ?? [], id: \.self) { Text("Серия \($0)").tag($0) }
                    }
                }
                if !options.voices.isEmpty {
                    Picker("Озвучка", selection: $options.voice) {
                        ForEach(options.voices) { Text($0.name).tag($0.id) }
                    }
                }
                Picker("Качество просмотра", selection: $playQuality) { qualityChoices }
                Picker("Качество загрузки", selection: $downloadQuality) { qualityChoices }
                if loadingOptions {
                    HStack(spacing: 10) {
                        ProgressView()
                        Text("Загружаем озвучки и серии…").font(.footnote).foregroundStyle(.secondary)
                    }
                }
                if let optionsError {
                    Text(optionsError).font(.footnote).foregroundStyle(.red)
                    Button("Повторить") { Task { await loadOptions() } }
                }
            }

            Section {
                Button { play() } label: { Label("Смотреть", systemImage: "play.fill") }.disabled(busy)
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
        .task { await loadOptions() }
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
            Label("Скачано (\(saved.quality))", systemImage: "checkmark.circle.fill")
        } else if let saved, saved.state == .downloading {
            ProgressView(value: saved.progress) { Text("Загрузка \(Int(saved.progress * 100))%") }
        } else {
            Button {
                lookUp(Quality(rawValue: downloadQuality) ?? .p720) { link in
                    try downloads.start(movie, link: link)
                }
            } label: { Label("Скачать", systemImage: "arrow.down.circle") }
            .disabled(busy)
        }
    }

    /// Voiceovers and episodes load by themselves the first time a title is opened.
    private func loadOptions() async {
        guard library.options[movie.id] == nil, !loadingOptions else { return }
        loadingOptions = true
        optionsError = nil
        do {
            let link = try await API.stream(movie, quality: .p360, options: TitleOptions())
            // Don't undo a choice made through Play or Download in the meantime.
            if library.options[movie.id] == nil {
                options = link.options
                library.remember(link.options, for: movie, keep: false)
            }
        } catch {
            if !Task.isCancelled { optionsError = error.localizedDescription }
        }
        loadingOptions = false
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
        status = "Получаем видео…"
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
