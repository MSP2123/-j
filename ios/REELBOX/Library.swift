import Foundation

@MainActor
final class Library: ObservableObject {
    @Published private(set) var movies: [Movie] = Store.load("library.json", default: [])
    @Published private(set) var options: [String: TitleOptions] = Store.load("options.json", default: [:])

    init() {
        Posters.prefetch(movies) // anything missed last time
    }

    func sync() async throws {
        movies = try await API.discover()
        Store.save(movies, as: "library.json")
        Posters.prefetch(movies)
    }

    /// `keep` adds a title found by search to the library, so it is still there next time.
    func remember(_ value: TitleOptions, for movie: Movie, keep: Bool = true) {
        options[movie.id] = value
        Store.save(options, as: "options.json")
        if keep && !movies.contains(where: { $0.id == movie.id }) {
            movies.append(movie)
            Store.save(movies, as: "library.json")
        }
    }
}
