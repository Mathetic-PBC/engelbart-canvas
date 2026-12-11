// engelbart-keys: the part of quick capture Electron cannot do (2026-11-17).
//
//   * It watches for a bare modifier tapped twice (⌘⌘): Electron's globalShortcut registers chords only.
//   * It says what is in front when the bar opens: the app, and, when Engelbart is trusted for Accessibility, the window's
//     title, the page or file it shows and the text selected in it.
//
// One process, started by src/main/capture/keys.cjs and talked to over stdin and stdout, a JSON object per line:
//
//   in   {"watch":"cmd"}        which modifier to watch: cmd, ctrl, opt, shift, or "" for none
//   in   {"front":7}            asks what is in front; the number comes back with the answer
//   in   {"prompt":"ax"}        shows macOS's own "allow Accessibility" dialog (only when not yet trusted)
//   out  {"ready":true,"ax":false}
//   out  {"tap":"cmd","front":{…}}   the watched modifier was tapped twice; what was in front at that moment
//   out  {"front":{…},"id":7}
//
// A double tap is the watched modifier pressed and released twice inside DOUBLE (the design's rule: alone each time, no
// other key and no click between). The modifier state is polled, not tapped: CGEventSource.flagsState needs no event tap,
// and a key pressed in between shows in secondsSinceLastEventType, so ⌘C then ⌘V is not a double tap.

import AppKit
import ApplicationServices

setbuf(stdout, nil)

let MODS: [String: UInt64] = ["cmd": 0x100000, "ctrl": 0x40000, "opt": 0x80000, "shift": 0x20000]
let ALL: UInt64 = 0x1E0000
let HOLD = 0.35    // a press longer than this is a hold, not a tap
let DOUBLE = 0.45  // the second tap ends within this of the first tap's end
let POLL = 12      // ms

func emit(_ object: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: object), let line = String(data: data, encoding: .utf8) else { return }
  print(line)
}

// ---------------------------------------------------------------- what is in front

func axValue(_ element: AXUIElement, _ name: String) -> AnyObject? {
  var value: AnyObject?
  return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
}
func axString(_ element: AXUIElement, _ name: String) -> String? {
  if let s = axValue(element, name) as? String, !s.isEmpty { return s }
  if let u = axValue(element, name) as? URL { return u.absoluteString }
  return nil
}
func axElement(_ element: AXUIElement, _ name: String) -> AXUIElement? {
  guard let value = axValue(element, name), CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
  return (value as! AXUIElement)
}

// The text selected in the focused element, or in the web page that holds it (a browser's selection belongs to the page,
// and the focused element is often a node inside it).
func selectedText(_ focused: AXUIElement) -> String? {
  var at: AXUIElement? = focused
  for _ in 0..<12 {
    guard let el = at else { break }
    if let s = axString(el, kAXSelectedTextAttribute as String) { return s }
    at = axElement(el, kAXParentAttribute as String)
  }
  return nil
}
// The address of the page the focused element is in: the nearest web area's AXURL (Chrome, Arc, Safari and Firefox).
func pageURL(_ focused: AXUIElement) -> String? {
  var at: AXUIElement? = focused
  for _ in 0..<40 {
    guard let el = at else { break }
    if (axValue(el, kAXRoleAttribute as String) as? String) == "AXWebArea", let u = axString(el, "AXURL") { return u }
    at = axElement(el, kAXParentAttribute as String)
  }
  return nil
}
// A page's web area, looked for from the window down: the focus is not in the page when the address bar holds it.
func webArea(_ root: AXUIElement, _ depth: Int = 0) -> AXUIElement? {
  if (axValue(root, kAXRoleAttribute as String) as? String) == "AXWebArea" { return root }
  if depth > 9 { return nil }
  guard let kids = axValue(root, kAXChildrenAttribute as String) as? [AXUIElement] else { return nil }
  for kid in kids.prefix(24) { if let found = webArea(kid, depth + 1) { return found } }
  return nil
}

func front() -> [String: Any] {
  var out: [String: Any] = ["ax": AXIsProcessTrusted()]
  guard let app = NSWorkspace.shared.frontmostApplication else { return out }
  out["app"] = app.localizedName ?? ""
  out["bundle"] = app.bundleIdentifier ?? ""
  out["pid"] = Int(app.processIdentifier)
  // Its window in front, by the window server's number (what `screencapture -l` takes; ⌘K in the bar, 2026-11-22): the
  // list is front to back, and layer 0 is where an app's own windows are. Asks for neither Accessibility nor the screen.
  if let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] {
    for info in list {
      guard (info[kCGWindowOwnerPID as String] as? Int) == Int(app.processIdentifier), (info[kCGWindowLayer as String] as? Int) == 0 else { continue }
      let bounds = info[kCGWindowBounds as String] as? [String: Any]
      let w = (bounds?["Width"] as? Double) ?? 0, h = (bounds?["Height"] as? Double) ?? 0
      if w < 80 || h < 80 { continue } // a tooltip or a tab strip's own window
      if let number = info[kCGWindowNumber as String] as? Int { out["window"] = number; break }
    }
    // Every app's own windows on screen, front to back, with where each is (the window server's points, from the top
    // left of the main display, as Electron's screen counts): ⌘K takes the one in front on the display the bar opened on
    // (2026-12-04, Hudson: "a screenshot should be of my laptop if i did cmd cmd there").
    var windows: [[String: Any]] = []
    for info in list {
      guard (info[kCGWindowLayer as String] as? Int) == 0, let number = info[kCGWindowNumber as String] as? Int else { continue }
      let bounds = info[kCGWindowBounds as String] as? [String: Any]
      let x = (bounds?["X"] as? Double) ?? 0, y = (bounds?["Y"] as? Double) ?? 0
      let w = (bounds?["Width"] as? Double) ?? 0, h = (bounds?["Height"] as? Double) ?? 0
      if w < 80 || h < 80 { continue }
      windows.append(["n": number, "pid": (info[kCGWindowOwnerPID as String] as? Int) ?? 0, "app": (info[kCGWindowOwnerName as String] as? String) ?? "", "x": x, "y": y, "w": w, "h": h])
      if windows.count >= 40 { break }
    }
    out["windows"] = windows
  }
  guard AXIsProcessTrusted() else { return out }
  let el = AXUIElementCreateApplication(app.processIdentifier)
  AXUIElementSetMessagingTimeout(el, 0.25)
  // Chromium builds its accessibility tree only for a client that asks for it.
  AXUIElementSetAttributeValue(el, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
  let window = axElement(el, kAXFocusedWindowAttribute as String)
  if let w = window {
    if let t = axString(w, kAXTitleAttribute as String) { out["title"] = t }
    if let d = axString(w, kAXDocumentAttribute as String) { out["document"] = d }
  }
  let focused = axElement(el, kAXFocusedUIElementAttribute as String)
  if let f = focused {
    if let s = selectedText(f) { out["selection"] = String(s.prefix(20000)) }
    if let u = pageURL(f) { out["url"] = u }
  }
  if out["url"] == nil, let w = window, let area = webArea(w) {
    if let u = axString(area, "AXURL") { out["url"] = u }
    if out["selection"] == nil, let s = axString(area, kAXSelectedTextAttribute as String) { out["selection"] = String(s.prefix(20000)) }
  }
  return out
}

// ---------------------------------------------------------------- the double tap

var watched = ""            // the modifier's name, "" for none
var lastFlags: UInt64 = 0
var downAt = 0.0            // when the watched modifier went down alone; 0 when it is not a lone press
var firstDownAt = 0.0       // the first tap's press, kept until the second tap ends or the pair lapses
var lastTapAt = 0.0         // when the first tap ended

func now() -> Double { ProcessInfo.processInfo.systemUptime }
// Seconds since anything but a modifier was pressed: a key, or a mouse button.
func sinceOther() -> Double {
  let types: [CGEventType] = [.keyDown, .leftMouseDown, .rightMouseDown, .otherMouseDown]
  return types.map { CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: $0) }.min() ?? .infinity
}

func poll() {
  guard let mask = MODS[watched] else { return }
  let flags = CGEventSource.flagsState(.combinedSessionState).rawValue & ALL
  if flags == lastFlags { return }
  let was = lastFlags, t = now()
  lastFlags = flags
  if was == 0 && flags == mask { downAt = t; return }
  if was == mask && flags == 0 && downAt > 0 {
    let pressed = downAt
    downAt = 0
    if t - pressed > HOLD || sinceOther() < t - pressed { lastTapAt = 0; return }
    if lastTapAt > 0 && t - lastTapAt < DOUBLE && sinceOther() > t - firstDownAt {
      lastTapAt = 0
      emit(["tap": watched, "front": front()])
    } else { lastTapAt = t; firstDownAt = pressed }
    return
  }
  downAt = 0; lastTapAt = 0 // another modifier joined, or the watched one was let go out of a chord
}

let timer = DispatchSource.makeTimerSource(queue: .main)
timer.schedule(deadline: .now(), repeating: .milliseconds(POLL), leeway: .milliseconds(2))
timer.setEventHandler { poll() }
timer.resume()

// ---------------------------------------------------------------- commands

FileHandle.standardInput.readabilityHandler = { handle in
  let data = handle.availableData
  if data.isEmpty { exit(0) } // Engelbart quit
  for line in (String(data: data, encoding: .utf8) ?? "").split(separator: "\n") {
    guard let object = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any] else { continue }
    DispatchQueue.main.async {
      if let name = object["watch"] as? String { watched = MODS[name] == nil ? "" : name; lastFlags = 0; downAt = 0; lastTapAt = 0 }
      if let id = object["front"] { emit(["front": front(), "id": id]) }
      if (object["prompt"] as? String) == "ax" {
        _ = AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary)
      }
    }
  }
}

emit(["ready": true, "ax": AXIsProcessTrusted()])
RunLoop.main.run()
