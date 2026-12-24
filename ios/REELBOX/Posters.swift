import SwiftUI

/// Posters are saved on the device, so they also show without internet.
enum Posters {
    private static let folder: URL = {
        var url = Store.folder.appending(path: "Posters", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? url.setResourceValues(values)
        return url
    }()
    private static let memory = NSCache<NSString, UIImage>()

    private static func file(_ movie: Movie) -> URL {
        folder.appending(path: movie.id.replacingOccurrences(of: "/", with: "-"))
    }

    /// From memory or disk if saved, otherwise downloaded and saved.
    static func image(for movie: Movie) async -> UIImage? {
        if let image = memory.object(forKey: movie.id as NSString) { return image }
        if let data = try? Data(contentsOf: file(movie)), let image = UIImage(data: data) {
            memory.setObject(image, forKey: movie.id as NSString)
            return image
        }
        guard let url = movie.posterURL,
              let (data, response) = try? await URLSession.shared.data(from: url),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let image = UIImage(data: data) else { return nil }
        try? data.write(to: file(movie), options: .atomic)
        memory.setObject(image, forKey: movie.id as NSString)
        return image
    }

    /// Fetches every missing poster, a few at a time.
    static func prefetch(_ movies: [Movie]) {
        let missing = movies.filter { !FileManager.default.fileExists(atPath: file($0).path) }
        Task.detached(priority: .utility) {
            await withTaskGroup(of: Void.self) { group in
                for (index, movie) in missing.enumerated() {
                    if index >= 4 { await group.next() }
                    group.addTask { _ = await image(for: movie) }
                }
            }
        }
    }
}

struct PosterImage: View {
    let movie: Movie
    @State private var image: UIImage?

    var body: some View {
        Color.gray.opacity(0.25)
            .aspectRatio(2 / 3, contentMode: .fit)
            .overlay {
                if let image { Image(uiImage: image).resizable().scaledToFill() }
            }
            .clipShape(RoundedRectangle(cornerRadius: 8))
            .task(id: movie.poster) { image = await Posters.image(for: movie) }
    }
}
