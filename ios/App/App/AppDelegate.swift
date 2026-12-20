import UIKit
import WebKit
import AuthenticationServices
import UserNotifications
import EventKit
import EventKitUI
import ARKit
import AVFoundation
import Vision
import Capacitor

// The house iOS shell (~/code/tools/ios-shell, from Cinema Roll's of 2026-12-10).
// THIS FILE IS THE SAME IN EVERY APP: what differs is in Info.plist
// (ShellSite, ShellRouting, ShellSignInPath, the URL scheme, WKAppBoundDomains)
// and capacitor.config.json. Change it in the template and re-stamp.
//
// The screens are the app's website (capacitor.config.json server.url), so
// every web deploy reaches this app like any browser; nothing here needs
// rebuilding for an ordinary change. Only Matt runs it (a direct install from
// his Mac), for his iPhone Duo: inside an app the page covers the whole
// screen, including the strip under the phone's own status column.
//
// What this file adds is what only an app can do:
//   - Google sign-in in the system sign-in sheet (Google refuses embedded web
//     views). The page asks through the shellAuth message; the sheet opens
//     ShellSignInPath on the site, which hands Google's tokens back through
//     <scheme>://auth#…, and they go to window.__shellAuthResult.
//   - Notifications. A web view has no Push API, so the app registers with
//     Apple and tells the page its device token (window.__shellDevice); the
//     page files it with the account and the app's push Lambda sends through
//     Apple. Permission is asked only when the page asks, never at launch. A
//     tap opens the screen the notification names. The page also sets the
//     icon's number and takes notifications down (shellBadge, shellClear).
//   - <scheme>://open#/some/route opens that screen.
//   - window.__shellStatus: how far down the phone's status items reach.
//   - the shell-foreground event, for the page's new-version check.
//   - Buttons on a notification (HouseShell/2, 2026-12-17, Suppergood): a
//     push whose aps.category is house.snooze or house.snooze.calendar shows
//     "Remind me in 30 min" (the phone shows it again by itself, no server)
//     and "Add to calendar" (Apple's add-event sheet, filled in from the
//     push's `calendar`; iOS 17+ needs no calendar permission for it). The
//     page can open the same sheet (shellCalendar).
//   - Approve / Deny on a notification (2026-12-17, Around Table Round's
//     access requests): a push whose aps.category is house.approve carries
//     `decide` = { url, body, label }. Either button POSTs body plus
//     { answer: "yes" | "no" } to url (one of the app's own hosts) without
//     opening the app; the body carries the server's own signed permission,
//     the phone adds nothing. The phone must be unlocked. A quiet note says
//     how it went; a failure says to open the app.
//   - Watching for sleep (HouseShell/3, 2026-12-18, Newsprinted's bedtime
//     reading): the page asks shellFace {op: "start" | "stop"} and gets
//     window.__shellFace({mode, face, closed, …}) once a second. The front
//     camera only, nothing kept, nothing sent; see FaceWatch at the end.
//
// The page knows it is in here by "HouseShell/<n>" in the user agent
// (capacitor.config.json appendUserAgent; the page's houseShell.js). Raise the
// number in the template when the page needs to know the shell can do
// something new.
@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate, WKScriptMessageHandler, ASWebAuthenticationPresentationContextProviding, UNUserNotificationCenterDelegate {

    var window: UIWindow?
    // Per-app facts, from Info.plist.
    static func fact(_ key: String) -> String { return Bundle.main.object(forInfoDictionaryKey: key) as? String ?? "" }
    static let site = fact("ShellSite")
    static let name = fact("CFBundleDisplayName")
    /// "hash" (routes after #, as Vue's hash router) or "path".
    static let hashRoutes = fact("ShellRouting") != "path"
    static let signInPath = fact("ShellSignInPath").isEmpty ? "/#/native-signin" : fact("ShellSignInPath")
    static let hosts: [String] = (Bundle.main.object(forInfoDictionaryKey: "WKAppBoundDomains") as? [String] ?? [])
    static let scheme: String = {
        let types = Bundle.main.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]]
        return (types?.first?["CFBundleURLSchemes"] as? [String])?.first ?? "houseshell"
    }()
    static func ours(_ host: String?) -> Bool { guard let host else { return false }; return hosts.contains(host) }

    /// The script that takes the page to a route of the site.
    func goScript(_ route: String, fresh: Bool) -> String {
        if AppDelegate.hashRoutes {
            return fresh ? "location.href = '/?open=' + Date.now() + '#' + \(jsString(route))" : "location.hash = \(jsString(route))"
        }
        return "location.href = \(jsString(route))"
    }

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // For looking at a screen in the simulator: `simctl launch … --open /insights`.
        let args = ProcessInfo.processInfo.arguments
        if let at = args.firstIndex(of: "--open"), at + 1 < args.count, args[at + 1].hasPrefix("/") {
            launchRoute = args[at + 1]
        }
        UNUserNotificationCenter.current().delegate = self
        registerNotificationButtons()
        return true
    }
    var launchRoute: String?
    #if DEBUG
    static let sandbox = true
    #else
    static let sandbox = false
    #endif

    var keyWindow: UIWindow? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        return scenes.flatMap { $0.windows }.first { $0.isKeyWindow } ?? scenes.first?.windows.first
    }

    var webView: WKWebView? {
        return (keyWindow?.rootViewController as? CAPBridgeViewController)?.webView
    }

    func becameActive() {
        addHooks()
        watchStatus()
        UNUserNotificationCenter.current().delegate = self
        refreshDevice(ask: false)
        flushOpen()
        if let route = launchRoute {
            // The site has to have loaded before a route means anything.
            launchRoute = nil
            DispatchQueue.main.asyncAfter(deadline: .now() + 4) {
                // A fresh load, so a screen that reads its address once (sign-in) sees it.
                self.webView?.evaluateJavaScript(self.goScript(route, fresh: true), completionHandler: nil)
            }
        }
        // The web view's own visibility events don't reliably fire when the
        // app comes forward; the page listens for this to check for a new build.
        webView?.evaluateJavaScript("window.dispatchEvent(new Event('shell-foreground'))", completionHandler: nil)
        lastPulse = Date()
        faceWatch.resume()
        journal("came forward at \(here) after \(resignedAt.map { "\(Int(Date().timeIntervalSince($0)))s away" } ?? "launch")")
        watchForBlank()
    }

    /// Where the page is, for the journal: path and route, short.
    var here: String {
        guard let url = webView?.url else { return "-" }
        return String((url.path + (url.fragment.map { "#" + $0 } ?? "")).prefix(60))
    }

    // ----- a blank or frozen page heals itself (from Cinema Roll, 2026-12-11..13)
    // Matt met two faults in Cinema Roll's shell: opening the app to a blank
    // screen, and a page whose taps did nothing. The phone's own reports
    // showed the second was the page's script spinning; the cause of either
    // is still not known. What is known is how they look, so the shell checks
    // for exactly that:
    //   - blank: 4, 7, 11 and 15 seconds after coming forward it looks at the
    //     screen (and asks WebKit for a picture as a second opinion); one flat
    //     colour twice running is loaded again.
    //   - frozen: once a second it asks the page a nothing question; a page
    //     silent for 5 seconds (20 just after a load), that still can't answer
    //     a last question in 1.5, has its process ended and is loaded again.
    // At most twice in ten minutes, so a slow connection can never loop.
    // Everything is written to Documents/shell-journal.txt on the phone (read
    // it from the Mac: `xcrun devicectl device copy from --device <phone>
    // --domain-type appDataContainer --domain-identifier <app id> --source
    // Documents/shell-journal.txt --destination <file>`), which a frozen page
    // or a force quit cannot lose. A drawn page is also handed what was seen
    // as a console.error, which reaches Sentry where the app reports there.
    static let lookTimes = [4.0, 7.0, 11.0, 15.0]
    static let stuckAfter = 14.0
    var blankStreak = 0
    var blankRound = 0
    var roundStart = Date()
    var roundNoted = false
    var rounds = 0
    var resignedAt: Date?
    var heals: [Date] = []

    func resignedActive() { resignedAt = Date(); faceWatch.pause(); journal("left at \(here)") }

    // ----- watching for sleep: the camera runs only while the page wants it and the app is in front
    lazy var faceWatch = FaceWatch { [weak self] said in
        guard let data = try? JSONSerialization.data(withJSONObject: said), let json = String(data: data, encoding: .utf8) else { return }
        DispatchQueue.main.async {
            self?.webView?.evaluateJavaScript("window.__shellFace && window.__shellFace(\(json))", completionHandler: nil)
        }
    }

    func watchForBlank() {
        blankRound += 1
        blankStreak = 0
        roundStart = Date()
        roundNoted = false
        rounds += 1
        let round = blankRound
        for delay in AppDelegate.lookTimes {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) { self.lookForBlank(round: round) }
        }
    }

    func lookForBlank(round: Int) {
        guard round == blankRound, UIApplication.shared.applicationState == .active, let web = webView else { return }
        let loading = web.isLoading
        let progress = Int(web.estimatedProgress * 100)
        let since = Date().timeIntervalSince(roundStart)
        // What is on the glass, believed only once it has been seen to work on this phone.
        let screen = AppDelegate.screenPicture(of: web).map { AppDelegate.look($0) }
        if let screen, !screen.flat { UserDefaults.standard.set(true, forKey: "screenLookWorks") }
        let trusted = UserDefaults.standard.bool(forKey: "screenLookWorks")
        var decided = false
        let decide: (String, Bool) -> Void = { snap, snapBlank in
            guard !decided else { return }
            decided = true
            guard round == self.blankRound else { return }
            let blank = trusted ? (screen?.flat ?? snapBlank) : snapBlank
            if !blank {
                // The journal says when a blank start came good, so one look is never the whole story.
                if self.blankStreak > 0 { self.journal("drawn: +\(Int(since))s, after \(self.blankStreak) blank look\(self.blankStreak == 1 ? "" : "s")") }
                self.blankStreak = 0
                self.tellTrail()
                return
            }
            self.blankStreak += 1
            // Two blank looks running is worth telling Sentry about; one is
            // usually a slow start (the page's own network wait is 4 s too).
            let said = "+\(Int(since))s load=\(loading ? 1 : 0) prog=\(progress) snap=\(snap) screen=\(screen.map { $0.flat ? "flat#\($0.hex)" : "drawn" } ?? "none")\(trusted ? "" : "?")"
            self.note(said)
            if self.blankStreak >= 2 { self.markTrailWorth() }
            if self.blankStreak >= 2, !loading || since >= AppDelegate.stuckAfter {
                self.heal(what: said)
            }
        }
        let config = WKSnapshotConfiguration()
        config.snapshotWidth = 64
        web.takeSnapshot(with: config) { image, _ in
            let seen = image.map { AppDelegate.look($0) }
            decide(seen.map { $0.flat ? "flat#\($0.hex)" : "drawn" } ?? "failed", seen?.flat ?? true)
        }
        // A stuck load never answers the snapshot.
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { decide("silent", true) }
    }

    static func screenPicture(of view: UIView) -> UIImage? {
        guard view.bounds.width > 0, view.bounds.height > 0, view.window != nil else { return nil }
        let size = CGSize(width: 48, height: (48 * view.bounds.height / view.bounds.width).rounded())
        return UIGraphicsImageRenderer(size: size).image { _ in
            view.drawHierarchy(in: CGRect(origin: .zero, size: size), afterScreenUpdates: false)
        }
    }

    /// Whether the picture is one colour all over (nothing drawn), and that colour.
    static func look(_ image: UIImage) -> (flat: Bool, hex: String) {
        let side = 24
        var pixels = [UInt8](repeating: 0, count: side * side * 4)
        guard let cg = image.cgImage,
              let context = CGContext(data: &pixels, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4,
                                      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return (false, "") }
        context.draw(cg, in: CGRect(x: 0, y: 0, width: side, height: side))
        let hex = String(format: "%02x%02x%02x", pixels[0], pixels[1], pixels[2])
        for i in stride(from: 0, to: pixels.count, by: 4) {
            for c in 0..<3 where abs(Int(pixels[i + c]) - Int(pixels[c])) > 8 { return (false, hex) }
        }
        return (true, hex)
    }

    static let trailKey = "blankTrail"
    // Put in the trail itself once the healer has something to say: two blank
    // looks in a row, or it acted (a reload, or held back). A trail without it
    // is never sent, so a single look stays in the journal. (It was a separate
    // flag until 2026-12-19; a flag can outlive the trail it was about.)
    static let worthMark = "(worth telling)"
    static let oldWorthKey = "blankTrailWorth"

    func markTrailWorth() {
        var trail = UserDefaults.standard.stringArray(forKey: AppDelegate.trailKey) ?? []
        guard !trail.contains(AppDelegate.worthMark) else { return }
        trail.append(AppDelegate.worthMark)
        UserDefaults.standard.set(trail, forKey: AppDelegate.trailKey)
    }

    func note(_ line: String) {
        var trail = UserDefaults.standard.stringArray(forKey: AppDelegate.trailKey) ?? []
        if !roundNoted {
            roundNoted = true
            let how = rounds <= 1 ? "cold start" : "back after \(Int(Date().timeIntervalSince(resignedAt ?? launchedAt)))s away"
            trail.append("[\(ISO8601DateFormatter().string(from: roundStart)) \(how), app up \(Int(Date().timeIntervalSince(launchedAt)))s]")
        }
        trail.append(line)
        var kept = Array(trail.suffix(30))
        if trail.contains(AppDelegate.worthMark), !kept.contains(AppDelegate.worthMark) { kept.append(AppDelegate.worthMark) }
        UserDefaults.standard.set(kept, forKey: AppDelegate.trailKey)
        NSLog("%@", "\(AppDelegate.name) blank look: \(line)")
        journal("blank: \(line)")
    }

    /// A drawn page reports what was seen, and only then is it forgotten.
    func tellTrail() {
        UserDefaults.standard.removeObject(forKey: AppDelegate.oldWorthKey)
        guard let trail = UserDefaults.standard.stringArray(forKey: AppDelegate.trailKey), !trail.isEmpty, let web = webView else { return }
        guard trail.contains(AppDelegate.worthMark) else {
            UserDefaults.standard.removeObject(forKey: AppDelegate.trailKey) // in the journal already
            return
        }
        let message = "The iOS shell saw a blank screen: " + String(trail.filter { $0 != AppDelegate.worthMark }.joined(separator: " | ").prefix(1500))
        let js = "(function(){var a=document.getElementById('app')||document.body;if(!a||!a.childElementCount)return 'wait';console.error(\(jsString(message)));return 'sent'})()"
        web.evaluateJavaScript(js) { result, _ in
            if result as? String == "sent" { UserDefaults.standard.removeObject(forKey: AppDelegate.trailKey) }
        }
    }

    func heal(what: String, frozen: Bool = false) {
        blankRound += 1 // no more looks this time forward
        let now = Date()
        heals = heals.filter { now.timeIntervalSince($0) < 600 }
        guard heals.count < 2, let web = webView else { note("left alone: healed twice in ten minutes"); markTrailWorth(); return }
        heals.append(now)
        let second = heals.count == 2
        let ask = "(function(){try{var a=document.getElementById('app')||document.body;return JSON.stringify({rs:document.readyState,kids:a?a.childElementCount:-1,text:(document.body.innerText||'').length,at:(location.pathname+location.hash).slice(0,50),vis:document.visibilityState,age:Math.round(performance.now()/1000)})}catch(x){return 'threw '+x}})()"
        var done = false
        let go: (String) -> Void = { said in
            guard !done else { return }
            done = true
            let note = "url=\(web.url?.absoluteString.prefix(60) ?? "nil") \(what) try=\(second ? "2 worker-removed" : "1") page=\(said)"
            self.note("healed: \(note)")
            self.markTrailWorth()
            // Wherever this build loads from (the simulator can point at a local copy).
            let home = (self.keyWindow?.rootViewController as? CAPBridgeViewController)?.bridge?.config.serverURL ?? URL(string: AppDelegate.site)!
            var parts = URLComponents(url: home, resolvingAgainstBaseURL: false)!
            if !parts.path.hasSuffix("/") { parts.path += "/" }
            parts.queryItems = [URLQueryItem(name: "healed", value: String(note.prefix(600)))]
            self.lastStatus = ""
            let load = {
                web.stopLoading()
                // A page whose script is stuck holds on to its process, and a
                // new load into it waits for ever, so the process is ended
                // first. Private WebKit call, fine for an app only Matt
                // installs; skipped if a later iOS drops it.
                let end = NSSelectorFromString("_killWebContentProcessAndResetState")
                if frozen, web.responds(to: end) { web.perform(end) }
                web.load(URLRequest(url: parts.url!, cachePolicy: .reloadIgnoringLocalCacheData))
                let round = self.blankRound
                DispatchQueue.main.asyncAfter(deadline: .now() + 8) {
                    guard round == self.blankRound else { return }
                    self.roundStart = Date()
                    self.lookForBlank(round: round)
                }
            }
            if second {
                web.configuration.websiteDataStore.removeData(ofTypes: [WKWebsiteDataTypeServiceWorkerRegistrations], modifiedSince: .distantPast) { load() }
            } else {
                load()
            }
        }
        web.evaluateJavaScript(ask) { result, error in
            go((result as? String) ?? "no answer: \(error?.localizedDescription ?? "nil")")
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { go("silent") }
    }

    var lastPulse = Date()
    var lastSize = ""
    static let frozenAfter = 5.0
    static let frozenAfterLoad = 20.0
    var lastLoadAt = Date()
    var lastURL = ""
    var checkingSilence = false

    func feelPulse() {
        guard let web = webView else { return }
        let size = "\(Int(web.bounds.width))x\(Int(web.bounds.height))"
        if size != lastSize { journal("size \(lastSize.isEmpty ? "-" : lastSize) -> \(size) at \(here)"); lastSize = size }
        let url = web.url.map { "\($0.scheme ?? "")://\($0.host ?? "")\($0.path)?\($0.query ?? "")" } ?? ""
        if web.isLoading || url != lastURL { lastLoadAt = Date(); lastURL = url }
        let asked = Date()
        web.evaluateJavaScript("1") { _, _ in
            self.lastPulse = Date()
            let took = self.lastPulse.timeIntervalSince(asked)
            if took > 0.7 { self.journal("slow answer \(Int(took * 1000))ms at \(self.here)") }
        }
        let quiet = Date().timeIntervalSince(lastPulse)
        let young = Date().timeIntervalSince(lastLoadAt) < AppDelegate.frozenAfterLoad
        let limit = young ? AppDelegate.frozenAfterLoad : AppDelegate.frozenAfter
        guard quiet >= limit, !web.isLoading, !checkingSilence else { return }
        // Busy is not frozen: one last question, a second and a half to answer.
        checkingSilence = true
        let at = here
        var settled = false
        web.evaluateJavaScript("1") { _, error in
            guard !settled, error == nil else { return }
            settled = true
            self.checkingSilence = false
            self.lastPulse = Date()
            self.journal("busy \(Int(quiet + Date().timeIntervalSince(asked)))s, recovered at \(at)")
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
            guard !settled else { return }
            settled = true
            self.checkingSilence = false
            self.lastPulse = Date() // one heal per silence
            let said = "page silent \(Int(Date().timeIntervalSince(asked) + quiet))s (frozen) at \(at) load=0 prog=\(Int(web.estimatedProgress * 100))"
            self.note(said)
            self.heal(what: said, frozen: true)
        }
    }

    static let journalURL = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("shell-journal.txt")
    var journalLines: [String] = (try? String(contentsOf: AppDelegate.journalURL, encoding: .utf8))?.split(separator: "\n").map(String.init) ?? []
    static let journalStamp: DateFormatter = { let f = DateFormatter(); f.dateFormat = "MM-dd HH:mm:ss"; return f }()

    func journal(_ line: String) {
        journalLines.append("\(AppDelegate.journalStamp.string(from: Date())) \(line)")
        if journalLines.count > 400 { journalLines.removeFirst(journalLines.count - 400) }
        try? journalLines.joined(separator: "\n").write(to: AppDelegate.journalURL, atomically: true, encoding: .utf8)
    }

    // ----- how far down the phone's own status items reach
    // On the iPhone Duo the clock, Wi-Fi ring and the rest sit in a column down
    // the right edge, over the page, and the page can stand its own bar under
    // them. They aren't a fixed height: a live activity (a recording, a timer)
    // is added at the top and pushes the rest down over the first button
    // (Matt, 2026-12-10). iOS 27.1 says where they are (reserved regions of
    // the occlusion kind), with no notice when that changes, so it is read
    // once a second while the app is in front and the page is told when it
    // moves: window.__shellStatus = { bottom, regions } and the
    // shell-status event (src/utils/duo.js).
    var statusTimer: Timer?
    var lastStatus = ""

    func watchStatus() {
        readStatus()
        guard statusTimer == nil else { return }
        statusTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in
            guard UIApplication.shared.applicationState == .active else { return }
            self.readStatus()
            self.feelPulse()
        }
    }

    func readStatus() {
        guard #available(iOS 27.1, *), let web = webView else { return }
        let width = web.bounds.width
        var bottom: CGFloat = 0
        var parts: [String] = []
        for region in web.reservedRegions(kind: .occlusion) where region.isActive {
            let f = region.frame
            parts.append("[\(Int(f.minX)),\(Int(f.minY)),\(Int(f.width)),\(Int(f.height))]")
            // Only what sits in the strip down the right edge, from the top.
            if f.midX > width - 120, f.minY < 300 { bottom = max(bottom, f.maxY) }
        }
        // Sent every second; the page only acts when it differs from what it
        // holds. Sent once on change, it was lost whenever it arrived before
        // the page was ready or the page reloaded itself, and the column sat
        // at its fixed fallback under a live activity until something moved
        // (Matt, 2026-12-11, Movie Hat: "the details are covering the buttons").
        let b = Int(bottom.rounded())
        let js = "(function(){var s=window.__shellStatus;if(s&&s.bottom===\(b)&&s.n===\(parts.count))return;window.__shellStatus={bottom:\(b),n:\(parts.count),regions:[\(parts.joined(separator: ","))]};window.dispatchEvent(new Event('shell-status'));})()"
        if js != lastStatus {
            lastStatus = js
            NSLog("\(AppDelegate.name) status regions: \(parts.joined(separator: " ")) bottom \(Int(bottom))")
        }
        web.evaluateJavaScript(js, completionHandler: nil)
    }

    // ----- messages from the page
    var hooksAdded = false
    func addHooks() {
        guard !hooksAdded, let web = webView else { return }
        for name in ["shellAuth", "shellPush", "shellBadge", "shellClear", "shellDelivered", "shellCalendar", "shellFace"] {
            web.configuration.userContentController.add(self, name: name)
        }
        hooksAdded = true
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        // Only our own site may ask.
        let host = message.frameInfo.request.url?.host
        guard AppDelegate.ours(host) || host == "localhost" else { return }
        if message.name == "shellAuth" {
            // Which account the page wants (an app may sign in to a second service); letters only.
            let account = (message.body as? [String: Any])?["account"] as? String ?? "main"
            signIn(account: String(account.filter { $0.isLetter || $0.isNumber }.prefix(24)))
        } else if message.name == "shellPush" {
            refreshDevice(ask: true)
        } else if message.name == "shellBadge" {
            if let n = (message.body as? NSNumber)?.intValue, n >= 0 {
                UNUserNotificationCenter.current().setBadgeCount(n, withCompletionHandler: nil)
            }
        } else if message.name == "shellClear" {
            let body = message.body as? [String: Any]
            let center = UNUserNotificationCenter.current()
            if body?["all"] as? Bool == true {
                center.removeAllDeliveredNotifications()
            } else if let ids = body?["ids"] as? [String], !ids.isEmpty {
                center.removeDeliveredNotifications(withIdentifiers: ids)
            }
        } else if message.name == "shellFace" {
            let op = (message.body as? [String: Any])?["op"] as? String
            DispatchQueue.main.async { op == "start" ? self.faceWatch.start() : self.faceWatch.stop() }
        } else if message.name == "shellCalendar" {
            if let event = message.body as? [String: Any] { DispatchQueue.main.async { self.offerCalendar(event) } }
        } else if message.name == "shellDelivered" {
            UNUserNotificationCenter.current().getDeliveredNotifications { shown in
                let list = shown.map { ["id": $0.request.identifier, "tag": $0.request.content.userInfo["tag"] as? String ?? ""] }
                guard let data = try? JSONSerialization.data(withJSONObject: list), let json = String(data: data, encoding: .utf8) else { return }
                DispatchQueue.main.async {
                    self.webView?.evaluateJavaScript("window.__shellDelivered && window.__shellDelivered(\(json))", completionHandler: nil)
                }
            }
        }
    }

    // ----- notifications
    // The page is told three things, kept current: the device token, whether
    // this is Apple's sandbox (a build installed from the Mac), and the permission.
    var permission = "default"
    var lastDeviceScript = ""

    func refreshDevice(ask: Bool) {
        let center = UNUserNotificationCenter.current()
        center.getNotificationSettings { settings in
            switch settings.authorizationStatus {
            case .authorized, .provisional, .ephemeral:
                self.permission = "granted"
                DispatchQueue.main.async { UIApplication.shared.registerForRemoteNotifications(); self.injectDevice() }
            case .denied:
                self.permission = "denied"
                DispatchQueue.main.async { self.injectDevice() }
            default:
                self.permission = "default"
                guard ask else { DispatchQueue.main.async { self.injectDevice() }; return }
                center.requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
                    self.permission = granted ? "granted" : "denied"
                    DispatchQueue.main.async {
                        if granted { UIApplication.shared.registerForRemoteNotifications() }
                        self.injectDevice()
                    }
                }
            }
        }
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        UserDefaults.standard.set(deviceToken.map { String(format: "%02x", $0) }.joined(), forKey: "apnsToken")
        injectDevice()
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NSLog("\(AppDelegate.name): push registration failed: \(error)")
    }

    /// window.__shellDevice, now and on every later page load.
    func injectDevice() {
        let token = UserDefaults.standard.string(forKey: "apnsToken") ?? ""
        let js = "window.__shellDevice = { token: '\(token)', sandbox: \(AppDelegate.sandbox), permission: '\(permission)' }; window.dispatchEvent(new Event('shell-device'));"
        guard let web = webView else { return }
        // A new script only when something changed; the latest one added runs
        // last and wins. (Never removeAllUserScripts: Capacitor's own bridge is one.)
        if js != lastDeviceScript {
            web.configuration.userContentController.addUserScript(WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true))
            lastDeviceScript = js
        }
        web.evaluateJavaScript(js, completionHandler: nil)
    }

    // With the app open a notification still shows, as the web app's did.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list, .sound, .badge])
    }

    // A tap opens the screen the notification names: one of the site's addresses
    // becomes its route; anything else (a theater's ticket page) opens in Safari.
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        if response.actionIdentifier == "house.snooze" {
            snooze(response.notification, then: completionHandler)
            return
        }
        if response.actionIdentifier == "house.yes" || response.actionIdentifier == "house.no" {
            decide(response.notification, answer: response.actionIdentifier == "house.yes" ? "yes" : "no", then: completionHandler)
            return
        }
        defer { completionHandler() }
        if response.actionIdentifier == "house.calendar" {
            if let event = response.notification.request.content.userInfo["calendar"] as? [String: Any] {
                // The app is coming forward (a foreground action): wait for a window to present from.
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { self.offerCalendar(event) }
            }
            return
        }
        guard response.actionIdentifier == UNNotificationDefaultActionIdentifier,
              let navigate = response.notification.request.content.userInfo["navigate"] as? String else { return }
        var route: String?
        if navigate.hasPrefix("/") {
            route = navigate
        } else if let url = URL(string: navigate), AppDelegate.ours(url.host) {
            if AppDelegate.hashRoutes {
                route = (url.fragment?.hasPrefix("/") == true) ? url.fragment : "/"
            } else {
                route = (url.path.isEmpty ? "/" : url.path) + (url.query.map { "?" + $0 } ?? "") + (url.fragment.map { "#" + $0 } ?? "")
            }
        } else if let url = URL(string: navigate), url.scheme == "https" {
            DispatchQueue.main.async { UIApplication.shared.open(url) }
            return
        }
        guard let route else { return }
        DispatchQueue.main.async {
            // A tap that STARTED the app arrives before the site has loaded:
            // hand it to the launch path, which waits and loads fresh.
            if Date().timeIntervalSince(self.launchedAt) < 4 {
                self.launchRoute = route
                self.becameActive()
            } else {
                self.pendingRoute = route
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { self.flushOpen() }
            }
        }
    }
    let launchedAt = Date()

    // ----- notification buttons: snooze, and add to calendar
    func registerNotificationButtons() {
        let snooze = UNNotificationAction(identifier: "house.snooze", title: "Remind me in 30 min", options: [], icon: UNNotificationActionIcon(systemImageName: "clock"))
        let yes = UNNotificationAction(identifier: "house.yes", title: "Approve", options: [.authenticationRequired], icon: UNNotificationActionIcon(systemImageName: "checkmark"))
        let no = UNNotificationAction(identifier: "house.no", title: "Deny", options: [.authenticationRequired, .destructive], icon: UNNotificationActionIcon(systemImageName: "xmark"))
        let calendar = UNNotificationAction(identifier: "house.calendar", title: "Add to calendar", options: [.foreground], icon: UNNotificationActionIcon(systemImageName: "calendar.badge.plus"))
        UNUserNotificationCenter.current().setNotificationCategories([
            UNNotificationCategory(identifier: "house.snooze", actions: [snooze], intentIdentifiers: [], options: []),
            UNNotificationCategory(identifier: "house.snooze.calendar", actions: [snooze, calendar], intentIdentifiers: [], options: []),
            UNNotificationCategory(identifier: "house.approve", actions: [yes, no], intentIdentifiers: [], options: [])
        ])
    }

    /// Approve / Deny (house.approve): POSTs the push's decide.body plus the answer to decide.url, in the background.
    func decide(_ notification: UNNotification, answer: String, then done: @escaping () -> Void) {
        let info = notification.request.content.userInfo
        guard let decide = info["decide"] as? [String: Any],
              let link = decide["url"] as? String, let url = URL(string: link),
              url.scheme == "https", AppDelegate.ours(url.host) else { done(); return }
        var body = (decide["body"] as? [String: Any]) ?? [:]
        body["answer"] = answer
        var request = URLRequest(url: url, timeoutInterval: 20)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        let who = (decide["label"] as? String) ?? notification.request.content.title
        let verb = answer == "yes" ? "approve" : "deny"
        var task: UIBackgroundTaskIdentifier = .invalid
        task = UIApplication.shared.beginBackgroundTask { UIApplication.shared.endBackgroundTask(task); task = .invalid }
        URLSession.shared.dataTask(with: request) { data, response, _ in
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            let reply = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
            let content = UNMutableNotificationContent()
            if status == 200 {
                content.title = (reply?["said"] as? String) ?? (answer == "yes" ? "Approved" : "Denied")
                content.body = who
            } else {
                content.title = "Didn't go through"
                content.body = "Open the app to \(verb) \(who)."
                content.sound = .default
                if let navigate = info["navigate"] { content.userInfo = ["navigate": navigate] }
            }
            DispatchQueue.main.async { self.journal("decide \(answer): \(status)") }
            let note = UNNotificationRequest(identifier: "decided-\(UUID().uuidString)", content: content, trigger: nil)
            UNUserNotificationCenter.current().add(note) { _ in
                done()
                DispatchQueue.main.async { if task != .invalid { UIApplication.shared.endBackgroundTask(task); task = .invalid } }
            }
        }.resume()
    }

    /// Shows the same notification again later, from the phone itself; it keeps its buttons, so it can be snoozed again.
    func snooze(_ notification: UNNotification, then done: @escaping () -> Void) {
        let content = notification.request.content.mutableCopy() as! UNMutableNotificationContent
        let minutes = (content.userInfo["snoozeMinutes"] as? NSNumber)?.doubleValue ?? 30
        content.sound = .default
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(60, minutes * 60), repeats: false)
        let request = UNNotificationRequest(identifier: "snooze-\(UUID().uuidString)", content: content, trigger: trigger)
        UNUserNotificationCenter.current().add(request) { error in
            if let error { NSLog("\(AppDelegate.name): snooze failed: \(error)") }
            done()
        }
    }

    let eventStore = EKEventStore()

    /// Apple's add-event sheet, filled in: { title, notes, start (ISO 8601), minutes, url }. One tap on Add.
    func offerCalendar(_ info: [String: Any]) {
        guard let root = keyWindow?.rootViewController else { return }
        var top = root
        while let shown = top.presentedViewController { top = shown }
        let event = EKEvent(eventStore: eventStore)
        event.title = (info["title"] as? String) ?? AppDelegate.name
        event.notes = info["notes"] as? String
        let iso = ISO8601DateFormatter()
        let start = (info["start"] as? String).flatMap { iso.date(from: $0) } ?? Date().addingTimeInterval(15 * 60)
        let minutes = (info["minutes"] as? NSNumber)?.doubleValue ?? 15
        event.startDate = start
        event.endDate = start.addingTimeInterval(max(5, minutes) * 60)
        if let link = info["url"] as? String, let url = URL(string: link) { event.url = url }
        event.addAlarm(EKAlarm(relativeOffset: 0))
        let sheet = EKEventEditViewController()
        sheet.eventStore = eventStore
        sheet.event = event
        sheet.editViewDelegate = self
        top.present(sheet, animated: true)
    }

    // ----- Google sign-in, in the system sheet
    var session: ASWebAuthenticationSession?

    func signIn(account: String) {
        session?.cancel()
        let path = AppDelegate.signInPath
        guard let url = URL(string: "\(AppDelegate.site)\(path)\(path.contains("?") ? "&" : "?")account=\(account)") else { return }
        let session = ASWebAuthenticationSession(url: url, callbackURLScheme: AppDelegate.scheme) { callback, error in
            self.session = nil
            var result: [String: String] = [:]
            if let callback, let fragment = callback.fragment {
                var parts = URLComponents()
                parts.percentEncodedQuery = fragment
                for item in parts.queryItems ?? [] where ["idToken", "accessToken", "error"].contains(item.name) {
                    result[item.name] = item.value ?? ""
                }
            }
            if result.isEmpty {
                let cancelled = (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin
                result["error"] = cancelled ? "cancelled" : (error?.localizedDescription ?? "Sign-in didn't finish.")
            }
            DispatchQueue.main.async { self.tellPage(result) }
        }
        session.presentationContextProvider = self
        // Share Safari's cookies, so an account already signed in to Google there is offered.
        session.prefersEphemeralWebBrowserSession = false
        self.session = session
        session.start()
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        return keyWindow ?? ASPresentationAnchor()
    }

    func tellPage(_ result: [String: String]) {
        guard let data = try? JSONSerialization.data(withJSONObject: result), let json = String(data: data, encoding: .utf8) else { return }
        webView?.evaluateJavaScript("window.__shellAuthResult && window.__shellAuthResult(\(json))", completionHandler: nil)
    }

    // ----- links into the app: <scheme>://open#/route
    var pendingRoute: String?

    func handle(url: URL) {
        guard url.scheme == AppDelegate.scheme else {
            _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, open: url, options: [:])
            return
        }
        if url.host == "open", let route = url.fragment, route.hasPrefix("/") {
            pendingRoute = route
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { self.flushOpen() }
        }
    }

    func flushOpen() {
        guard let route = pendingRoute, let web = webView else { return }
        pendingRoute = nil
        web.evaluateJavaScript(goScript(route, fresh: false), completionHandler: nil)
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        if url.scheme == AppDelegate.scheme { handle(url: url); return true }
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func jsString(_ s: String) -> String {
        let data = try? JSONSerialization.data(withJSONObject: [s])
        let arr = String(data: data ?? Data(), encoding: .utf8) ?? "[\"\"]"
        return String(arr.dropFirst().dropLast())
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }
}

extension AppDelegate: EKEventEditViewDelegate {
    func eventEditViewController(_ controller: EKEventEditViewController, didCompleteWith action: EKEventEditViewAction) {
        controller.dismiss(animated: true)
        let said = action == .saved ? "added" : "cancelled"
        webView?.evaluateJavaScript("window.__shellCalendarResult && window.__shellCalendarResult('\(said)')", completionHandler: nil)
    }
}

/// Watching for sleep (HouseShell/3, 2026-12-18; Matt: Newsprinted's bedtime page should "watch my face and detect
/// when I've fallen asleep"). Once a second it tells the page { mode, face, closed (0 open … 1 shut), light/luma,
/// ratio }: mode "depth" (ARKit face tracking, which sees by infrared, so in the dark) where the phone has it, else
/// "camera" (Vision's face landmarks on the front camera, which needs some light), "denied" or "none". Frames are
/// looked at and dropped; nothing is kept or sent. The page decides what counts as asleep.
final class FaceWatch: NSObject, ARSessionDelegate, AVCaptureVideoDataOutputSampleBufferDelegate {
    private let tell: ([String: Any]) -> Void
    init(tell: @escaping ([String: Any]) -> Void) { self.tell = tell }

    // On the main thread.
    private var wanted = false
    private var ar: ARSession?
    private var capture: AVCaptureSession?
    // On `queue`.
    private let queue = DispatchQueue(label: "house.face")
    private var lastTold = Date.distantPast
    private var orientation: CGImagePropertyOrientation = .leftMirrored

    static var depth: Bool { ARFaceTrackingConfiguration.isSupported }

    func start() {
        wanted = true
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized: begin()
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { ok in
                DispatchQueue.main.async { ok ? self.begin() : self.tell(["mode": "denied"]) }
            }
        default: tell(["mode": "denied"])
        }
    }
    func stop() { wanted = false; end() }
    /// The app went to the back: the camera stops, and comes back with the app.
    func pause() { end() }
    func resume() { if wanted { begin() } }

    private func end() {
        ar?.pause()
        ar = nil
        if let c = capture { queue.async { c.stopRunning() } }
        capture = nil
    }

    private func begin() {
        guard wanted, ar == nil, capture == nil, AVCaptureDevice.authorizationStatus(for: .video) == .authorized else { return }
        if FaceWatch.depth {
            let c = ARFaceTrackingConfiguration()
            // The slowest frame rate there is: a reading a second is plenty, and the phone stays cool.
            if let slow = ARFaceTrackingConfiguration.supportedVideoFormats.min(by: { $0.framesPerSecond < $1.framesPerSecond }) { c.videoFormat = slow }
            c.isLightEstimationEnabled = true
            let s = ARSession()
            s.delegate = self
            s.delegateQueue = queue
            s.run(c, options: [.resetTracking])
            ar = s
            tell(["mode": "depth", "face": false])
        } else {
            startCamera()
        }
    }

    // ----- depth (ARKit)
    func session(_ session: ARSession, didUpdate frame: ARFrame) {
        let now = Date()
        guard now.timeIntervalSince(lastTold) >= 1 else { return }
        lastTold = now
        var said: [String: Any] = ["mode": "depth", "face": false]
        if let face = frame.anchors.compactMap({ $0 as? ARFaceAnchor }).first, face.isTracked {
            let l = face.blendShapes[.eyeBlinkLeft]?.doubleValue ?? 0
            let r = face.blendShapes[.eyeBlinkRight]?.doubleValue ?? 0
            said["face"] = true
            said["closed"] = ((l + r) / 2 * 100).rounded() / 100
        }
        if let light = frame.lightEstimate?.ambientIntensity { said["light"] = Int(light) }
        tell(said)
    }
    func session(_ session: ARSession, didFailWithError error: Error) {
        tell(["mode": "depth", "face": false, "error": String(error.localizedDescription.prefix(120))])
    }

    // ----- camera (Vision)
    private func startCamera() {
        guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .front),
              let input = try? AVCaptureDeviceInput(device: device) else { tell(["mode": "none"]); return }
        let s = AVCaptureSession()
        s.sessionPreset = .vga640x480
        let out = AVCaptureVideoDataOutput()
        out.alwaysDiscardsLateVideoFrames = true
        out.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarFullRange]
        out.setSampleBufferDelegate(self, queue: queue)
        guard s.canAddInput(input), s.canAddOutput(out) else { tell(["mode": "none"]); return }
        s.addInput(input)
        s.addOutput(out)
        capture = s
        tell(["mode": "camera", "face": false])
        queue.async { s.startRunning() }
    }

    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        let now = Date()
        guard now.timeIntervalSince(lastTold) >= 1, let pixels = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        lastTold = now
        var said: [String: Any] = ["mode": "camera", "face": false, "luma": FaceWatch.luma(pixels)]
        // The phone may be held any way up: the last way that found a face first, then the others.
        let ways: [CGImagePropertyOrientation] = [.leftMirrored, .rightMirrored, .upMirrored, .downMirrored]
        for way in [orientation] + ways.filter({ $0 != orientation }) {
            let ask = VNDetectFaceLandmarksRequest()
            try? VNImageRequestHandler(cvPixelBuffer: pixels, orientation: way).perform([ask])
            guard let face = ask.results?.first, let marks = face.landmarks else { continue }
            orientation = way
            said["face"] = true
            if let l = FaceWatch.openness(marks.leftEye), let r = FaceWatch.openness(marks.rightEye) {
                let ratio = (l + r) / 2
                said["ratio"] = (ratio * 1000).rounded() / 1000
                // A first guess (an open eye's outline is ~0.3 as tall as wide, a shut one ~0.1); the page shows the
                // ratio so a night's readings can set it properly.
                said["closed"] = (max(0, min(1, (0.28 - ratio) / 0.16)) * 100).rounded() / 100
            }
            break
        }
        tell(said)
    }

    /// An eye outline's height over its width.
    static func openness(_ eye: VNFaceLandmarkRegion2D?) -> Double? {
        guard let pts = eye?.normalizedPoints, pts.count >= 6 else { return nil }
        let xs = pts.map { Double($0.x) }, ys = pts.map { Double($0.y) }
        guard let x0 = xs.min(), let x1 = xs.max(), let y0 = ys.min(), let y1 = ys.max(), x1 > x0 else { return nil }
        return (y1 - y0) / (x1 - x0)
    }

    /// How bright the picture is, 0–255 (a sparse sample of the luma plane), so the page can say "too dark to see".
    static func luma(_ pixels: CVPixelBuffer) -> Int {
        CVPixelBufferLockBaseAddress(pixels, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(pixels, .readOnly) }
        guard CVPixelBufferGetPlaneCount(pixels) > 0, let base = CVPixelBufferGetBaseAddressOfPlane(pixels, 0) else { return -1 }
        let w = CVPixelBufferGetWidthOfPlane(pixels, 0), h = CVPixelBufferGetHeightOfPlane(pixels, 0)
        let row = CVPixelBufferGetBytesPerRowOfPlane(pixels, 0)
        let bytes = base.assumingMemoryBound(to: UInt8.self)
        var sum = 0, n = 0
        for y in stride(from: 0, to: h, by: 16) { for x in stride(from: 0, to: w, by: 16) { sum += Int(bytes[y * row + x]); n += 1 } }
        return n > 0 ? sum / n : -1
    }
}
