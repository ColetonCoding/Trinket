// Watches the Windows desktop for the two things Trinket needs to know: which program is
// in focus (only its name and window title, never what is on screen), and where the
// taskbar is.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

// One small PowerShell helper does two jobs and prints a line of JSON whenever something
// changes:
//   { exe, title, desc }            the program in focus (checked every two seconds)
//   { left, top, right, bottom }    where the taskbar is (checked many times a second, on
//                                   its own thread, so he can ride a self-hiding taskbar)
const SCRIPT = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public class TrinketFocus {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
}
public class TrinketTaskbar {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string title);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  public static void Start() {
    Thread t = new Thread(Watch);
    t.IsBackground = true;
    t.Start();
  }
  static void Watch() {
    IntPtr h = IntPtr.Zero;
    string last = "";
    while (true) {
      try {
        RECT r;
        if (h == IntPtr.Zero) h = FindWindow("Shell_TrayWnd", null);
        if (h != IntPtr.Zero && GetWindowRect(h, out r)) {
          string line = "{\"left\":" + r.Left + ",\"top\":" + r.Top + ",\"right\":" + r.Right + ",\"bottom\":" + r.Bottom + "}";
          if (line != last) { last = line; Console.Out.WriteLine(line); Console.Out.Flush(); }
        } else {
          h = IntPtr.Zero; // the taskbar was restarted: look for it again
          Thread.Sleep(500);
        }
        Thread.Sleep(8);
      } catch (Exception) {
        // Never let a hiccup here stop the helper: the focus watching matters more.
        Thread.Sleep(2000);
      }
    }
  }
}
"@
[TrinketTaskbar]::Start()
$last = ''
while ($true) {
  $h = [TrinketFocus]::GetForegroundWindow()
  $sb = New-Object System.Text.StringBuilder 512
  [void][TrinketFocus]::GetWindowText($h, $sb, 512)
  [uint32]$procId = 0
  [void][TrinketFocus]::GetWindowThreadProcessId($h, [ref]$procId)
  $name = ''
  $desc = ''
  $p = Get-Process -Id $procId
  if ($p) {
    $name = $p.ProcessName
    try { $desc = $p.MainModule.FileVersionInfo.FileDescription } catch { $desc = '' }
  }
  $line = @{ exe = "$name"; title = $sb.ToString(); desc = "$desc" } | ConvertTo-Json -Compress
  if ($line -ne $last) { $last = $line; [Console]::Out.WriteLine($line) }
  Start-Sleep -Milliseconds 2000
}
`;

// Runs a PowerShell script that prints one JSON object per line, restarting it if it stops.
function runScript({ dir, name, script, onLine, onError }) {
  if (process.platform !== 'win32') return { stop() {} };
  const file = path.join(dir, name);
  fs.writeFileSync(file, '﻿' + script);
  let child = null;
  let stopped = false;

  const start = () => {
    child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    let buffer = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      let nl;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        try {
          onLine(JSON.parse(line));
        } catch {
          /* a half line; the next one will be whole */
        }
      }
    });
    child.on('error', (e) => onError && onError(e));
    child.on('exit', () => {
      if (!stopped) setTimeout(start, 5000);
    });
  };
  start();

  return {
    stop() {
      stopped = true;
      if (child) child.kill();
    },
  };
}

// onFocus({ exe, title, desc }) is called whenever the focused window changes, and
// onTaskbar({ left, top, right, bottom }) whenever the taskbar moves.
function watchDesktop({ dir, onFocus, onTaskbar, onError }) {
  try {
    fs.rmSync(path.join(dir, 'taskbar.ps1'), { force: true }); // left by an earlier version
  } catch {
    /* not there */
  }
  const onLine = (m) => {
    if (typeof m.top === 'number') onTaskbar(m);
    else if (typeof m.exe === 'string') onFocus(m);
  };
  return runScript({ dir, name: 'focus.ps1', script: SCRIPT, onLine, onError });
}

module.exports = { watchDesktop, SCRIPT };
