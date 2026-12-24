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
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 110, maximum: 180), spacing: 12)], spacing: 16) {
                    ForEach(shown) { movie in
                        NavigationLink(value: movie) { PosterCard(movie: movie) }.buttonStyle(.plain)
                    }
                }
                .padding()
                if shown.isEmpty && !busy {
                    Text("Sign in on the Account tab, then pull down to sync.")
                        .foregroundStyle(.secondary).padding()
                }
            }
            .overlay { if busy { ProgressView().controlSize(.large) } }
            .navigationTitle("REELBOX")
            .navigationDestination(for: Movie.self) { DetailView(movie: $0) }
            .searchable(text: $query, prompt: "Search HDRezka")
            .onSubmit(of: .search) { run { results = try await API.discover(query: query) } }
            .onChange(of: query) { results = nil }
            .refreshable { await perform { try await library.sync() } }
        }
    }

    private func run(_ work: @escaping () async throws -> Void) {
        Task { await perform(work) }
    }

    private func perform(_ work: () async throws -> Void) async {
        busy = true
        error = nil
        do { try await work() } catch { self.error = error.localizedDescription }
        busy = false
    }
}

struct PosterCard: View {
    let movie: Movie

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            AsyncImage(url: movie.posterURL) { image in
                image.resizable().scaledToFill()
            } placeholder: {
                Color.gray.opacity(0.25)
            }
            .frame(minWidth: 0, maxWidth: .infinity)
            .aspectRatio(2 / 3, contentMode: .fit)
            .clipShape(RoundedRectangle(cornerRadius: 8))
            Text(movie.title).font(.caption).lineLimit(2)
        }
    }
}
