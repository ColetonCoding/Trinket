// Watches which program is in focus on Windows and reports changes.
// It only reads the program's name and its window title, nothing on screen.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const SCRIPT = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class TrinketFocus {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
}
"@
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

// Reports where the Windows taskbar is, whenever it moves. With "automatically hide the
// taskbar" switched on it slides off the bottom of the screen and back; this is how he
// knows to go down and up with it. It runs separately from the focus watcher so that a
// problem in one never stops the other.
const TASKBAR_SCRIPT = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class TrinketTaskbar {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string title);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
}
"@
$last = ''
while ($true) {
  $h = [TrinketTaskbar]::FindWindow('Shell_TrayWnd', $null)
  $r = New-Object TrinketTaskbar+RECT
  if ($h -ne [IntPtr]::Zero -and [TrinketTaskbar]::GetWindowRect($h, [ref]$r)) {
    $line = '{"left":' + $r.Left + ',"top":' + $r.Top + ',"right":' + $r.Right + ',"bottom":' + $r.Bottom + '}'
    if ($line -ne $last) { $last = $line; [Console]::Out.WriteLine($line) }
  }
  Start-Sleep -Milliseconds 80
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

// onFocus({ exe, title, desc }) is called whenever the focused window changes.
function watchFocus({ dir, onFocus, onError }) {
  return runScript({ dir, name: 'focus.ps1', script: SCRIPT, onLine: onFocus, onError });
}

// onMove({ left, top, right, bottom }) is called whenever the taskbar moves.
function watchTaskbar({ dir, onMove, onError }) {
  return runScript({ dir, name: 'taskbar.ps1', script: TASKBAR_SCRIPT, onLine: onMove, onError });
}

module.exports = { watchFocus, watchTaskbar, SCRIPT, TASKBAR_SCRIPT };
