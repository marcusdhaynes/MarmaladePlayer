import SwiftUI
import WebKit
import AVFoundation
import MediaPlayer

// Marmaladeum SUR iOS container. sur://localhost serves the bundled uniform
// interface (www/, staged by sur/ios/build-unsigned.sh); downloaded SUR slots
// are NOT served (SurUpdater contentOnly, Apple 2.5.2). Bridges: WebKit PiP,
// background audio, Now Playing + remote commands, marmaladeplayer://join
// deep links, share sheet. Local-library persistent folders: not bridged.
@main struct MarmaladeumApp: App {
    var body: some Scene {
        WindowGroup {
            WebView()
                .onOpenURL { url in SurBridge.shared.route(url) }
        }
    }
}

final class SurBridge: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    static let shared = SurBridge()
    weak var webView: WKWebView?
    private var pendingURL: URL?
    private var loaded = false

    func route(_ url: URL) {
        pendingURL = url
        flush()
    }
    private func flush() {
        guard loaded, let url = pendingURL, let webView else { return }
        pendingURL = nil
        let arg = (try? JSONSerialization.data(withJSONObject: [url.absoluteString]))
            .flatMap { String(data: $0, encoding: .utf8) } ?? "[\"\"]"
        webView.evaluateJavaScript(
            "window.__surRouteDeepLink&&window.__surRouteDeepLink(\(arg)[0])")
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        loaded = true
        flush()
    }
    func js(_ code: String) { webView?.evaluateJavaScript(code) }

    func userContentController(_ controller: WKUserContentController,
                               didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any],
              let type = body["type"] as? String else { return }
        switch type {
        case "playback":
            updateNowPlaying(body)
        case "share":
            if let urlString = body["url"] as? String, let url = URL(string: urlString) {
                let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
                UIApplication.shared.connectedScenes
                    .compactMap { $0 as? UIWindowScene }
                    .first?.windows.first?.rootViewController?
                    .present(sheet, animated: true)
            }
        case "enterPip":
            // The bridge also calls webkitSetPresentationMode on the video;
            // nothing native to add for WKWebView HTML video PiP.
            break
        default:
            break
        }
    }

    private func updateNowPlaying(_ body: [String: Any]) {
        let playing = body["playing"] as? Bool ?? false
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: body["title"] as? String ?? "Marmaladeum",
            MPMediaItemPropertyArtist: "Marmaladeum",
            MPNowPlayingInfoPropertyPlaybackRate: playing ? (body["rate"] as? Double ?? 1) : 0,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: body["position"] as? Double ?? 0,
        ]
        if let duration = body["duration"] as? Double, duration > 0 {
            info[MPMediaItemPropertyPlaybackDuration] = duration
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        MPNowPlayingInfoCenter.default().playbackState = playing ? .playing : .paused
    }

    func installRemoteCommands() {
        let center = MPRemoteCommandCenter.shared()
        center.playCommand.addTarget { [weak self] _ in
            self?.js("window.__surMediaCommand&&window.__surMediaCommand('play')"); return .success
        }
        center.pauseCommand.addTarget { [weak self] _ in
            self?.js("window.__surMediaCommand&&window.__surMediaCommand('pause')"); return .success
        }
        center.togglePlayPauseCommand.addTarget { [weak self] _ in
            self?.js("window.__surMediaCommand&&window.__surMediaCommand('play')"); return .success
        }
        center.skipBackwardCommand.preferredIntervals = [10]
        center.skipBackwardCommand.addTarget { [weak self] _ in
            self?.js("window.__surMediaCommand&&window.__surMediaCommand('seekbackward')"); return .success
        }
        center.skipForwardCommand.preferredIntervals = [10]
        center.skipForwardCommand.addTarget { [weak self] _ in
            self?.js("window.__surMediaCommand&&window.__surMediaCommand('seekforward')"); return .success
        }
        center.changePlaybackPositionCommand.addTarget { [weak self] event in
            if let event = event as? MPChangePlaybackPositionCommandEvent {
                self?.js("window.__surMediaCommand&&window.__surMediaCommand('seekto',\(event.positionTime))")
            }
            return .success
        }
    }
}

struct WebView: UIViewRepresentable {
    final class Coordinator { let handler = SurSchemeHandler() }
    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
        try? AVAudioSession.sharedInstance().setActive(true)
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(context.coordinator.handler, forURLScheme: "sur")
        config.allowsInlineMediaPlayback = true
        config.allowsPictureInPictureMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController.add(SurBridge.shared, name: "surNative")
        let view = WKWebView(frame: .zero, configuration: config)
        view.allowsBackForwardNavigationGestures = true
        view.navigationDelegate = SurBridge.shared
        SurBridge.shared.webView = view
        SurBridge.shared.installRemoteCommands()
        view.load(URLRequest(url: URL(string: "sur://localhost/index.html")!))
        return view
    }
    func updateUIView(_ view: WKWebView, context: Context) {}
}

final class SurSchemeHandler: NSObject, WKURLSchemeHandler {
    private var stopped = Set<ObjectIdentifier>()

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, url.host == "localhost" else {
            let fallback = task.request.url ?? URL(string: "sur://localhost/")!
            return send(task, url: fallback, status: 404,
                        mime: "text/plain; charset=utf-8", data: Data("not found".utf8))
        }
        let method = task.request.httpMethod ?? "GET"
        guard method == "GET" || method == "HEAD" else {
            return send(task, url: url, status: 405, mime: "text/plain; charset=utf-8",
                        data: Data("method not allowed".utf8))
        }
        var path = url.path.removingPercentEncoding ?? url.path
        if path.isEmpty || path == "/" { path = "/index.html" }
        guard path.hasPrefix("/") else { return notFound(task, url) }
        let parts = path.dropFirst().split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard !parts.isEmpty,
              parts.allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".."
                  && !$0.contains("\\") && !$0.contains("\0") })
        else { return notFound(task, url) }
        if parts == ["sw.js"] {
            return send(task, url: url, status: 200,
                        mime: "text/javascript; charset=utf-8",
                        data: Data("// SUR native container: no service worker.\n".utf8))
        }
        serveBundled(task, url: url, parts: parts)
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
        stopped.insert(ObjectIdentifier(task as AnyObject))
    }

    private func serveBundled(_ task: WKURLSchemeTask, url: URL, parts: [String]) {
        guard let resources = Bundle.main.resourceURL else { return notFound(task, url) }
        let root = resources.appendingPathComponent("www", isDirectory: true).standardizedFileURL
        var file = root
        for part in parts { file = file.appendingPathComponent(part) }
        file = file.standardizedFileURL
        guard file.path.hasPrefix(root.path + "/") else { return notFound(task, url) }
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: file.path, isDirectory: &isDirectory),
              !isDirectory.boolValue,
              let data = try? Data(contentsOf: file)
        else { return notFound(task, url) }
        send(task, url: url, status: 200, mime: mime(for: parts.last ?? ""), data: data)
    }

    private func notFound(_ task: WKURLSchemeTask, _ url: URL) {
        send(task, url: url, status: 404, mime: "text/plain; charset=utf-8",
             data: Data("not found".utf8))
    }

    private func send(_ task: WKURLSchemeTask, url: URL, status: Int, mime: String, data: Data) {
        guard !stopped.contains(ObjectIdentifier(task as AnyObject)) else { return }
        let headers = ["Content-Type": mime,
                       "Content-Length": String(data.count),
                       "Cache-Control": "no-store"]
        guard let response = HTTPURLResponse(url: url, statusCode: status,
                                             httpVersion: "HTTP/1.1", headerFields: headers)
        else { return task.didFailWithError(URLError(.badServerResponse)) }
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }

    private func mime(for name: String) -> String {
        switch (name as NSString).pathExtension.lowercased() {
        case "html": return "text/html; charset=utf-8"
        case "js", "mjs": return "text/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json": return "application/json; charset=utf-8"
        case "webmanifest": return "application/manifest+json; charset=utf-8"
        case "svg": return "image/svg+xml; charset=utf-8"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "ico": return "image/x-icon"
        case "woff2": return "font/woff2"
        case "txt": return "text/plain; charset=utf-8"
        default: return "application/octet-stream"
        }
    }
}
