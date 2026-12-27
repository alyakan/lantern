import LanternStore
import UIKit
import WebKit

/// Answers a page's `lantern-picture://p/<path>` links: the picture at that path in the chat's artifacts folder is asked of the
/// Mac (see PagePictures) and handed to the web view as it comes. The Mac checks the path; nothing else is answered.
final class PictureHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "lantern-picture"

    private let loader: PagePictures
    /// The most pixels across a picture is asked for: twice what the screen shows, so it stays sharp zoomed in. Fixed by the
    /// first ask, so a picture half here isn't asked for at another width after the device turns.
    private var width: Int?
    /// Called at each ask: the page is laid out by then, though the web view says it has finished only once its pictures are in.
    var asked: (() -> Void)?

    init(source: PagePictureSource) {
        loader = PagePictures(source: source)
    }

    func stopAll() {
        loader.stopAll()
    }

    func webView(_ view: WKWebView, start task: any WKURLSchemeTask) {
        guard let url = task.request.url, url.host() == "p" else { return task.didFailWithError(URLError(.badURL)) }
        let width = width ?? max(1200, Int(view.bounds.width * view.traitCollection.displayScale * 2))
        self.width = width
        asked?()
        loader.load(String(url.path(percentEncoded: false).dropFirst()), width: width, id: ObjectIdentifier(task), into: TaskSink(task, url: url))
    }

    /// A task WebKit has stopped must not be touched again: the loader says nothing more of it.
    func webView(_: WKWebView, stop task: any WKURLSchemeTask) {
        loader.stop(ObjectIdentifier(task))
    }
}

/// One of the web view's requests for a picture, fed as the pieces arrive.
private final class TaskSink: PagePictureSink {
    private let task: any WKURLSchemeTask
    private let url: URL

    init(_ task: any WKURLSchemeTask, url: URL) {
        self.task = task
        self.url = url
    }

    func begin(type: String, length: Int) {
        task.didReceive(URLResponse(url: url, mimeType: type, expectedContentLength: length, textEncodingName: nil))
    }

    func take(_ data: Data) {
        task.didReceive(data)
    }

    func end() {
        task.didFinish()
    }

    func fail() {
        task.didFailWithError(URLError(.resourceUnavailable))
    }
}
