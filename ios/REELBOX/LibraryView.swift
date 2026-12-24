import SwiftUI

struct LibraryView: View {
    @EnvironmentObject private var library: Library
    @State private var query = ""
    @State private var results: [Movie]?
    @State private var busy = false
    @State private var error: String?

    private var shown: [Movie] {
        if let results { return results }
        if query.isEmpty { return library.movies }
        return library.movies.filter { $0.title.localizedCaseInsensitiveContains(query) }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                if let error { Text(error).font(.footnote).foregroundStyle(.red).padding(.horizontal) }
                if busy { ProgressView().padding(.top, 8) }
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 110, maximum: 180), spacing: 12)], spacing: 16) {
                    ForEach(shown) { movie in
                        NavigationLink(value: movie) { PosterCard(movie: movie) }.buttonStyle(.plain)
                    }
                }
                .padding()
                if shown.isEmpty && !busy {
                    Text(query.isEmpty ? "Войдите на вкладке «Аккаунт», затем потяните вниз для обновления." : "Ничего не найдено.")
                        .foregroundStyle(.secondary).padding()
                }
            }
            .navigationTitle("REELBOX")
            .navigationDestination(for: Movie.self) { DetailView(movie: $0) }
            .searchable(text: $query, prompt: "Поиск в HDRezka")
            .onChange(of: query) { results = nil; error = nil }
            // Search while typing: wait for a short pause, and drop the previous search.
            .task(id: query) { await search() }
            .onSubmit(of: .search) { Task { await search(now: true) } }
            .refreshable { await sync() }
        }
    }

    private func search(now: Bool = false) async {
        let text = query.trimmingCharacters(in: .whitespaces)
        guard text.count >= 2 else { busy = false; return }
        do {
            if !now { try await Task.sleep(for: .milliseconds(800)) }
            busy = true
            let found = try await API.discover(query: text)
            guard text == query.trimmingCharacters(in: .whitespaces) else { return }
            Posters.prefetch(found)
            results = found
            error = nil
        } catch {
            if Task.isCancelled { return } // a newer search replaced this one
            self.error = error.localizedDescription
        }
        busy = false
    }

    private func sync() async {
        do {
            try await library.sync()
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }
}

struct PosterCard: View {
    let movie: Movie

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            PosterImage(movie: movie)
            Text(movie.title).font(.caption).lineLimit(2)
        }
    }
}
