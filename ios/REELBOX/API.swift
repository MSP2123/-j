import Foundation

struct APIError: LocalizedError {
    let message: String
    var errorDescription: String? { message }

    /// The Worker and the parser answer in English; show the common ones in Russian.
    init(message: String) {
        let known: [(String, String)] = [
            ("Wrong or missing access key", "Неверный ключ доступа в приложении."),
            ("Login failed", "Не удалось войти. Проверьте логин и пароль."),
            ("login failed", "Не удалось войти. Проверьте логин и пароль."),
            ("Rate limit", "Слишком много запросов. Подождите минуту."),
            ("GH_TOKEN", "GitHub не запустил задачу. Проверьте GH_TOKEN в Cloudflare."),
            ("no playable streams", "Нет видео для этого фильма (возможно, заблокирован в регионе)."),
            ("Go Premium", "Для этого зеркала нужен Premium-аккаунт."),
            ("needs an account", "Нужно войти в аккаунт HDRezka."),
            ("found no titles", "Вход выполнен, но фильмы не найдены."),
            ("reach provider", "Сайт HDRezka недоступен."),
        ]
        self.message = known.first { message.contains($0.0) }?.1 ?? message
    }
}

struct StreamLink {
    let url: URL
    let quality: String
    let options: TitleOptions
}

/// The same REELBOX Worker the website uses.
enum API {
    static let worker = URL(string: "https://reelbox-metadata-parser.marksmurfik-d59.workers.dev")!

    private struct Reply: Decodable {
        var ok: Bool
        var error: String?
        var id: String?
        var url: String?
        var items: [Movie]?
        var voices: [Voice]?
        var seasons: [String: [String]]?
        var voice: String?
        var season: String?
        var episode: String?
        var quality: String?
    }

    private static func post(_ path: String, _ body: [String: String]) async throws -> Reply {
        var request = URLRequest(url: worker.appending(path: path))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("REELBOX-Personal-Client/1.0", forHTTPHeaderField: "User-Agent")
        request.httpBody = try JSONEncoder().encode(body)
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let reply = try? JSONDecoder().decode(Reply.self, from: data) else {
            throw APIError(message: "Неожиданный ответ (HTTP \((response as? HTTPURLResponse)?.statusCode ?? 0)).")
        }
        guard reply.ok else { throw APIError(message: reply.error ?? "Ошибка запроса.") }
        return reply
    }

    private static func signedIn() throws -> Credentials {
        guard let credentials = Keychain.load() else {
            throw APIError(message: "Сначала войдите на вкладке «Аккаунт».")
        }
        return credentials
    }

    /// Your HDRezka front page, or search results when `query` is given.
    static func discover(query: String = "") async throws -> [Movie] {
        let c = try signedIn()
        var body = ["domain": c.domain, "username": c.username, "password": c.password, "accessKey": Secrets.accessKey]
        if !query.isEmpty { body["query"] = query }
        return try await post("api/discover", body).items ?? []
    }

    /// Asks for a video link. A GitHub job finds it, so this takes a little while.
    static func stream(_ movie: Movie, quality: Quality, options: TitleOptions) async throws -> StreamLink {
        _ = try signedIn()
        let key = Secrets.accessKey
        let started = try await post("api/stream", [
            "accessKey": key, "sourceUrl": movie.sourceUrl, "quality": quality.rawValue,
            "voice": options.voice, "season": options.season, "episode": options.episode,
        ])
        guard let id = started.id else { throw APIError(message: "Запрос не запустился.") }
        for _ in 0..<45 {
            try await Task.sleep(for: .seconds(4))
            let reply = try await post("api/stream/status", ["id": id, "accessKey": key])
            guard let link = reply.url, let url = URL(string: link) else { continue }
            let found = TitleOptions(voices: reply.voices ?? [], seasons: reply.seasons ?? [:],
                                     voice: reply.voice ?? "", season: reply.season ?? "",
                                     episode: reply.episode ?? "")
            return StreamLink(url: url, quality: reply.quality ?? "", options: found)
        }
        throw APIError(message: "GitHub не ответил вовремя. Попробуйте ещё раз.")
    }
}
