import Foundation

struct Movie: Codable, Identifiable, Hashable {
    let id: String
    var title: String
    var description: String?
    var poster: String?
    var year: Int?
    var type: String
    var sourceUrl: String

    var isSeries: Bool { type == "series" }
    var posterURL: URL? { poster.flatMap { URL(string: $0) } }
}

struct Voice: Codable, Hashable, Identifiable {
    let id: String
    let name: String
}

/// What the last lookup told us about a title, so the menus work next time.
struct TitleOptions: Codable {
    var voices: [Voice] = []
    var seasons: [String: [String]] = [:]
    var voice = ""
    var season = ""
    var episode = ""

    var seasonList: [String] { seasons.keys.sorted { (Int($0) ?? 0) < (Int($1) ?? 0) } }
}

enum Quality: String, CaseIterable, Identifiable {
    case best = "2160", p1080 = "1080", p720 = "720", p480 = "480", p360 = "360"
    var id: String { rawValue }
    var label: String { self == .best ? "Лучшее" : "\(rawValue)p" }
}

/// Small JSON files in Application Support.
enum Store {
    static let folder: URL = {
        let url = URL.applicationSupportDirectory
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }()

    static func load<T: Decodable>(_ name: String, default value: T) -> T {
        guard let data = try? Data(contentsOf: folder.appending(path: name)),
              let decoded = try? JSONDecoder().decode(T.self, from: data) else { return value }
        return decoded
    }

    static func save<T: Encodable>(_ value: T, as name: String) {
        if let data = try? JSONEncoder().encode(value) {
            try? data.write(to: folder.appending(path: name), options: .atomic)
        }
    }
}
