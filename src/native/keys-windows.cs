// engelbart-keys for Windows (2026-12-09): what is in front when quick capture opens, as src/native/keys.swift says it
// on a Mac and in the same protocol (src/main/capture/keys.cjs talks to both):
//
//   in   {"watch":"ctrl"}       which modifier to watch: cmd and ctrl (both Ctrl here), opt (Alt), shift, "" for none
//   in   {"front":7}            asks what is in front; the number comes back with the answer
//   out  {"ready":true,"ax":true}
//   out  {"tap":"ctrl","front":{…}}  the watched modifier was tapped twice; what was in front at that moment
//   out  {"front":{"app":…,"bundle":…,"pid":…,"window":…,"title":…,"url":…,"selection":…},"id":7}
//   ({"prompt":…} is taken and answered by nothing: Windows asks no permission for any of this)
//
// `window` is the window's handle, which Electron's desktopCapturer names a window by ("window:<handle>:0"): Ctrl+K takes
// a picture of that window. `url` is a browser's address, read from its address bar, and `selection` the text selected
// in the focused element or what holds it, both through UI Automation, within ASK_MS: the bar opens with what is known.
//
// The double tap is told as the Mac's helper tells it, without hooking the keyboard: the state of the four modifiers and
// the mouse buttons is polled (GetAsyncKeyState, for those keys alone), and anything else pressed shows as the system's
// last input time moving (GetLastInputInfo) with no modifier change and no pointer movement to account for it, so
// Ctrl+C then Ctrl+V is not a double tap. Which key it was is never known.
//
// Built by scripts/build-keys.mjs with the C# compiler every Windows has (.NET Framework 4, so C# 5: no $"", no ?.).

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Automation;

static class EngelbartKeys {
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int most);
  [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr window);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
  [StructLayout(LayoutKind.Sequential)] struct LastInput { public uint Size; public uint Time; }
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LastInput info);
  [StructLayout(LayoutKind.Sequential)] struct Point { public int X; public int Y; }
  [DllImport("user32.dll")] static extern bool GetCursorPos(out Point point);

  const int ASK_MS = 300;
  const double HOLD = 0.35;   // a press longer than this is a hold, not a tap
  const double DOUBLE = 0.45; // the second tap ends within this of the first tap's end
  const int POLL = 12;        // ms
  const int CTRL = 1, ALT = 2, SHIFT = 4, WIN = 8;
  static readonly Dictionary<string, int> MODS = new Dictionary<string, int> { { "cmd", CTRL }, { "ctrl", CTRL }, { "opt", ALT }, { "shift", SHIFT } };
  static readonly HashSet<string> BROWSERS = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
    "chrome", "msedge", "brave", "vivaldi", "opera", "firefox", "chromium", "arc", "dia", "comet"
  };
  static readonly object OutLock = new object();
  static readonly Regex Scheme = new Regex(@"^[a-z][a-z0-9+.-]*://", RegexOptions.IgnoreCase);
  static readonly Regex Bare = new Regex(@"^[^\s/:]+\.[^\s/]+(?:[/?#]\S*)?$");
  static readonly Regex Asked = new Regex("\"front\"\\s*:\\s*(\\d+)");
  static readonly Regex Watch = new Regex("\"watch\"\\s*:\\s*\"(\\w*)\"");

  static void Emit(string line) {
    lock (OutLock) { Console.Out.Write(line + "\n"); Console.Out.Flush(); }
  }

  static string Q(string value) {
    var s = new StringBuilder("\"");
    foreach (char c in value ?? "") {
      if (c == '"') s.Append("\\\"");
      else if (c == '\\') s.Append("\\\\");
      else if (c == '\n') s.Append("\\n");
      else if (c == '\r') s.Append("\\r");
      else if (c == '\t') s.Append("\\t");
      else if (c < 0x20) s.Append("\\u").Append(((int)c).ToString("x4"));
      else s.Append(c);
    }
    return s.Append('"').ToString();
  }

  static string TitleOf(IntPtr window) {
    int length = GetWindowTextLength(window);
    if (length <= 0) return "";
    var text = new StringBuilder(length + 1);
    GetWindowText(window, text, text.Capacity);
    return text.ToString();
  }

  // A browser's address: its window's first edit field holding an address (the address bar comes before the page in
  // the tree). Chrome shows it without https://, so one is put back.
  static string AddressOf(IntPtr window) {
    var root = AutomationElement.FromHandle(window);
    var edit = root.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit));
    if (edit == null) return null;
    object pattern;
    if (!edit.TryGetCurrentPattern(ValuePattern.Pattern, out pattern)) return null;
    string value = (((ValuePattern)pattern).Current.Value ?? "").Trim();
    if (value == "") return null;
    if (Scheme.IsMatch(value)) return value;
    if (Bare.IsMatch(value)) return "https://" + value;
    return null;
  }

  // The text selected in the focused element, or in what holds it (a page's selection belongs to the document, and the
  // focus is often a node inside it); only in the window's own process.
  static string SelectionIn(uint pid) {
    var at = AutomationElement.FocusedElement;
    if (at == null || at.Current.ProcessId != (int)pid) return null;
    var walker = TreeWalker.ControlViewWalker;
    for (int i = 0; i < 12 && at != null; i++) {
      object pattern;
      if (at.TryGetCurrentPattern(TextPattern.Pattern, out pattern)) {
        var text = new StringBuilder();
        foreach (var range in ((TextPattern)pattern).GetSelection()) {
          text.Append(range.GetText(20000));
          if (text.Length >= 20000) break;
        }
        string s = text.ToString().Trim();
        return s == "" ? null : s.Substring(0, Math.Min(s.Length, 20000));
      }
      at = walker.GetParent(at);
    }
    return null;
  }

  static string Done(Task<string> task) {
    try { return task.Status == TaskStatus.RanToCompletion ? task.Result : null; } catch (Exception) { return null; }
  }

  static string Front() {
    IntPtr window = GetForegroundWindow();
    if (window == IntPtr.Zero) return "{}";
    uint pid;
    GetWindowThreadProcessId(window, out pid);
    string exe = "", app = "";
    try {
      var process = Process.GetProcessById((int)pid);
      exe = process.ProcessName;
      try { app = process.MainModule.FileVersionInfo.FileDescription ?? ""; } catch (Exception) { app = ""; }
    } catch (Exception) { exe = ""; }
    if (app.Trim() == "") app = exe;
    var parts = new List<string> {
      "\"app\":" + Q(app.Trim()), "\"bundle\":" + Q(exe.ToLowerInvariant()), "\"pid\":" + pid, "\"window\":" + window.ToInt64(), "\"ax\":true"
    };
    string title = TitleOf(window);
    if (title != "") parts.Add("\"title\":" + Q(title));
    // the address and the selection are asked at once, and what has come by ASK_MS is said
    IntPtr held = window;
    uint owner = pid;
    var url = BROWSERS.Contains(exe) ? Task.Run(() => AddressOf(held)) : null;
    var selection = Task.Run(() => SelectionIn(owner));
    try {
      if (url != null) Task.WaitAll(new Task[] { url, selection }, ASK_MS); else selection.Wait(ASK_MS);
    } catch (Exception) { }
    string address = url != null ? Done(url) : null, selected = Done(selection);
    if (address != null) parts.Add("\"url\":" + Q(address));
    if (selected != null) parts.Add("\"selection\":" + Q(selected));
    return "{" + string.Join(",", parts) + "}";
  }

  // ---------------------------------------------------------------- the double tap

  static volatile string watched = "";
  static volatile bool restart = true;

  static bool Down(int key) { return (GetAsyncKeyState(key) & 0x8000) != 0; }
  static int Flags() {
    int flags = 0;
    if (Down(0x11)) flags |= CTRL;
    if (Down(0x12)) flags |= ALT;
    if (Down(0x10)) flags |= SHIFT;
    if (Down(0x5B) || Down(0x5C)) flags |= WIN;
    return flags;
  }
  static bool Buttons() { return Down(0x01) || Down(0x02) || Down(0x04) || Down(0x05) || Down(0x06); }

  static void Watcher() {
    var clock = Stopwatch.StartNew();
    int lastFlags = 0;
    uint lastTick = 0;
    Point lastAt = new Point();
    double otherAt = -1e9, downAt = 0, firstDownAt = 0, lastTapAt = 0;
    while (true) {
      string name = watched;
      int mask;
      if (name == "" || !MODS.TryGetValue(name, out mask)) { Thread.Sleep(100); restart = true; continue; }
      double t = clock.Elapsed.TotalSeconds;
      var input = new LastInput { Size = (uint)Marshal.SizeOf(typeof(LastInput)) };
      GetLastInputInfo(ref input);
      Point at;
      GetCursorPos(out at);
      int flags = Flags();
      if (restart) { restart = false; lastFlags = flags; lastTick = input.Time; lastAt = at; downAt = 0; lastTapAt = 0; Thread.Sleep(POLL); continue; }
      // input the modifiers and the pointer do not account for: a key (which one is not known) or a button
      if (Buttons() || (input.Time != lastTick && flags == lastFlags && at.X == lastAt.X && at.Y == lastAt.Y)) otherAt = t;
      lastTick = input.Time; lastAt = at;
      if (flags != lastFlags) {
        int was = lastFlags;
        lastFlags = flags;
        double sinceOther = t - otherAt;
        if (was == 0 && flags == mask) downAt = t;
        else if (was == mask && flags == 0 && downAt > 0) {
          double pressed = downAt;
          downAt = 0;
          if (t - pressed > HOLD || sinceOther < t - pressed) lastTapAt = 0;
          else if (lastTapAt > 0 && t - lastTapAt < DOUBLE && sinceOther > t - firstDownAt) {
            lastTapAt = 0;
            string front;
            try { front = Front(); } catch (Exception) { front = "{}"; }
            Emit("{\"tap\":" + Q(name) + ",\"front\":" + front + "}");
          } else { lastTapAt = t; firstDownAt = pressed; }
        } else { downAt = 0; lastTapAt = 0; } // another modifier joined, or the watched one was let go out of a chord
      }
      Thread.Sleep(POLL);
    }
  }

  static int Main() {
    try { Console.OutputEncoding = new UTF8Encoding(false); } catch (Exception) { }
    try { Console.InputEncoding = new UTF8Encoding(false); } catch (Exception) { }
    Emit("{\"ready\":true,\"ax\":true}");
    var watcher = new Thread(Watcher) { IsBackground = true };
    watcher.Start();
    string line;
    while ((line = Console.In.ReadLine()) != null) {
      var watch = Watch.Match(line);
      if (watch.Success) { watched = MODS.ContainsKey(watch.Groups[1].Value) ? watch.Groups[1].Value : ""; restart = true; continue; }
      var asked = Asked.Match(line);
      if (!asked.Success) continue; // {"prompt":…}: nothing to ask on Windows
      string id = asked.Groups[1].Value;
      string front;
      try { front = Front(); } catch (Exception) { front = "{}"; }
      Emit("{\"front\":" + front + ",\"id\":" + id + "}");
    }
    return 0;
  }
}
