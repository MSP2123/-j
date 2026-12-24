import Foundation

struct Download: Codable, Identifiable {
    enum State: String, Codable { case downloading, paused, done, failed }

    let id: String // title, season and episode
    var movie: Movie
    var season: String
    var episode: String
    var quality: String
    var state: State = .downloading
    var progress: Double = 0
    var file: String?
    var error: String?

    var title: String {
        season.isEmpty ? movie.title : "\(movie.title) · S\(season) E\(episode)"
    }
    var fileURL: URL? { file.map { Downloads.folder.appending(path: $0) } }

    static func key(_ movie: Movie, season: String, episode: String) -> String {
        season.isEmpty ? movie.id : "\(movie.id)-s\(season)e\(episode)"
    }
}

/// Downloads keep running while the app is in the background.
final class Downloads: NSObject, ObservableObject, URLSessionDownloadDelegate {
    static let shared = Downloads()

    static let folder: URL = {
        var url = Store.folder.appending(path: "Videos", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true // films can be fetched again; keep them out of iCloud
        try? url.setResourceValues(values)
        return url
    }()

    @Published private(set) var items: [Download] = Store.load("downloads.json", default: [])
    var backgroundCompletion: (() -> Void)?
    private var tasks: [String: URLSessionDownloadTask] = [:]

    private lazy var session: URLSession = {
        let config = URLSessionConfiguration.background(withIdentifier: "com.msp2123.reelbox.downloads")
        config.sessionSendsLaunchEvents = true
        config.isDiscretionary = false
        return URLSession(configuration: config, delegate: self, delegateQueue: .main)
    }()

    private override init() {
        super.init()
        session.getAllTasks { running in
            DispatchQueue.main.async {
                for case let task as URLSessionDownloadTask in running where task.state == .running {
                    if let id = task.taskDescription, self.tasks[id] == nil { self.tasks[id] = task }
                }
                for index in self.items.indices where self.items[index].state == .downloading
                    && self.tasks[self.items[index].id] == nil {
                    self.items[index].state = .failed
                    self.items[index].error = "Прервано. Нажмите, чтобы повторить."
                }
                self.save()
            }
        }
    }

    func item(_ id: String) -> Download? { items.first { $0.id == id } }

    func start(_ movie: Movie, link: StreamLink) throws {
        guard link.url.pathExtension.lowercased() == "mp4" else {
            throw APIError(message: "Это видео доступно только для просмотра, сохранить его нельзя.")
        }
        let season = link.options.season, episode = link.options.episode
        let id = Download.key(movie, season: season, episode: episode)
        remove(id)
        Posters.prefetch([movie])
        items.insert(Download(id: id, movie: movie, season: season, episode: episode, quality: link.quality), at: 0)
        run(session.downloadTask(with: link.url), for: id)
        save()
    }

    func pause(_ id: String) {
        tasks.removeValue(forKey: id)?.cancel { data in
            DispatchQueue.main.async {
                if let data { try? data.write(to: self.resumeFile(id)) }
                self.update(id) { $0.state = .paused }
            }
        }
    }

    /// Returns false when there is nothing to resume and a new link is needed.
    func resume(_ id: String) -> Bool {
        guard let data = try? Data(contentsOf: resumeFile(id)) else { return false }
        try? FileManager.default.removeItem(at: resumeFile(id))
        run(session.downloadTask(withResumeData: data), for: id)
        update(id) { $0.state = .downloading; $0.error = nil }
        return true
    }

    func remove(_ id: String) {
        tasks.removeValue(forKey: id)?.cancel()
        if let url = item(id)?.fileURL { try? FileManager.default.removeItem(at: url) }
        try? FileManager.default.removeItem(at: resumeFile(id))
        items.removeAll { $0.id == id }
        save()
    }

    private func run(_ task: URLSessionDownloadTask, for id: String) {
        task.taskDescription = id
        tasks[id] = task
        task.resume()
    }

    private func resumeFile(_ id: String) -> URL { Self.folder.appending(path: "\(id).resume") }

    private func update(_ id: String, _ change: (inout Download) -> Void) {
        guard let index = items.firstIndex(where: { $0.id == id }) else { return }
        change(&items[index])
        save()
    }

    private func save() { Store.save(items, as: "downloads.json") }

    // MARK: URLSession (all calls arrive on the main queue)

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64,
                    totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        guard totalBytesExpectedToWrite > 0, let id = downloadTask.taskDescription,
              let index = items.firstIndex(where: { $0.id == id }) else { return }
        let progress = Double(totalBytesWritten) / Double(totalBytesExpectedToWrite)
        if progress - items[index].progress >= 0.005 { items[index].progress = progress }
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        guard let id = downloadTask.taskDescription else { return }
        let status = (downloadTask.response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200...299).contains(status) else {
            update(id) { $0.state = .failed; $0.error = "Сервер видео ответил \(status). Нажмите, чтобы повторить." }
            return
        }
        let name = "\(id).mp4"
        let destination = Self.folder.appending(path: name)
        try? FileManager.default.removeItem(at: destination)
        do {
            try FileManager.default.moveItem(at: location, to: destination)
            update(id) { $0.state = .done; $0.progress = 1; $0.file = name }
        } catch {
            update(id) { $0.state = .failed; $0.error = error.localizedDescription }
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let id = task.taskDescription else { return }
        if tasks[id] === task { tasks[id] = nil }
        // A cancel we asked for is not a failure; one by the system (app force-quit) is.
        guard let error = error as NSError?, error.code != NSURLErrorCancelled
                || error.userInfo[NSURLErrorBackgroundTaskCancelledReasonKey] != nil else { return }
        if let data = error.userInfo[NSURLSessionDownloadTaskResumeData] as? Data {
            try? data.write(to: resumeFile(id))
        }
        update(id) { $0.state = .failed; $0.error = error.localizedDescription }
    }

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        backgroundCompletion?()
        backgroundCompletion = nil
    }
}
