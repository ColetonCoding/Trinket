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

// onFocus({ exe, title, desc }) is called whenever the focused window changes.
function watchFocus({ dir, onFocus, onError }) {
  if (process.platform !== 'win32') return { stop() {} };
  const file = path.join(dir, 'focus.ps1');
  fs.writeFileSync(file, '﻿' + SCRIPT);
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
          onFocus(JSON.parse(line));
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

module.exports = { watchFocus };
