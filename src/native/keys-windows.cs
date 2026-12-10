// engelbart-keys for Windows (2026-12-09): what is in front when quick capture opens, as src/native/keys.swift says it
// on a Mac and in the same protocol (src/main/capture/keys.cjs talks to both):
//
//   in   {"front":7}            asks what is in front; the number comes back with the answer
//   out  {"ready":true,"ax":true}
//   out  {"front":{"app":…,"bundle":…,"pid":…,"window":…,"title":…,"url":…},"id":7}
//
// `window` is the window's handle, which Electron's desktopCapturer names a window by ("window:<handle>:0"): Ctrl+K takes
// a picture of that window. `url` is a browser's address, read from its address bar through UI Automation (no
// permission is asked on Windows), within URL_MS: the bar opens with what is known by then.
//
// No double tap here ({"watch":…} and {"prompt":…} are taken and answered by nothing): telling one needs every key's
// state polled, which is a keylogger's pattern to antivirus, and the app is unsigned. A chord opens the bar.
//
// Built by scripts/build-keys.mjs with the C# compiler every Windows has (.NET Framework 4, so C# 5: no $"", no ?.).

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Automation;

static class EngelbartKeys {
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int most);
  [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr window);

  const int URL_MS = 300;
  static readonly HashSet<string> BROWSERS = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
    "chrome", "msedge", "brave", "vivaldi", "opera", "firefox", "chromium", "arc", "dia", "comet"
  };
  static readonly object OutLock = new object();
  static readonly Regex Scheme = new Regex(@"^[a-z][a-z0-9+.-]*://", RegexOptions.IgnoreCase);
  static readonly Regex Bare = new Regex(@"^[^\s/:]+\.[^\s/]+(?:[/?#]\S*)?$");
  static readonly Regex Asked = new Regex("\"front\"\\s*:\\s*(\\d+)");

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

  static string Within(Func<string> work, int ms) {
    try {
      var task = Task.Run(work);
      return task.Wait(ms) ? task.Result : null;
    } catch (Exception) { return null; }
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
    if (BROWSERS.Contains(exe)) {
      IntPtr held = window;
      string url = Within(() => AddressOf(held), URL_MS);
      if (url != null) parts.Add("\"url\":" + Q(url));
    }
    return "{" + string.Join(",", parts) + "}";
  }

  static int Main() {
    try { Console.OutputEncoding = new UTF8Encoding(false); } catch (Exception) { }
    try { Console.InputEncoding = new UTF8Encoding(false); } catch (Exception) { }
    Emit("{\"ready\":true,\"ax\":true}");
    string line;
    while ((line = Console.In.ReadLine()) != null) {
      var asked = Asked.Match(line);
      if (!asked.Success) continue; // {"watch":…}, {"prompt":…}: nothing to do here
      string id = asked.Groups[1].Value;
      string front;
      try { front = Front(); } catch (Exception) { front = "{}"; }
      Emit("{\"front\":" + front + ",\"id\":" + id + "}");
    }
    return 0;
  }
}
