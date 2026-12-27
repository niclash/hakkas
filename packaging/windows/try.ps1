# SPDX-License-Identifier: GPL-2.0-only
# Installs the built package and tries it: the commands, then Hakkas Desktop in a window of its own
# with the thermostat running on the emulator, Ctrl+C in it, and removing it. For GitHub's machines
# (.github/workflows/windows.yml): it makes a user with a known password.
$ErrorActionPreference = 'Stop'
if ($env:CI -ne 'true') { throw 'only for a machine that is thrown away (CI=true)' }
function Check($what, $ok) { if (-not $ok) { throw "failed: $what" } else { "ok: $what" } }
function Wait($what, $seconds, $test) {
    for ($i = 0; $i -lt $seconds * 2; $i++) { if (& $test) { "ok: $what"; return }; Start-Sleep -Milliseconds 500 }
    throw "failed: $what (after $seconds s)"
}

$setup = (Get-ChildItem build/packages/hakkas-desktop-*.exe)[0].FullName
$p = Start-Process $setup '/VERYSILENT /SUPPRESSMSGBOXES /CURRENTUSER /LOG=build\setup.log' -Wait -PassThru
Check 'the installer' ($p.ExitCode -eq 0)
$app = "$env:LOCALAPPDATA\Programs\Hakkas Desktop"
$path = [Environment]::GetEnvironmentVariable('Path', 'User')
Check 'the commands are in the PATH' ($path -like "*$app\bin*")
$env:Path = "$app\bin;$env:Path"
Check 'the menu entry' (Test-Path "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Hakkas Desktop.lnk")
hakkas --version; Check 'hakkas' ($LASTEXITCODE -eq 0)
colibri-emulator --version; Check 'colibri-emulator' ($LASTEXITCODE -eq 0)
hakkas-desktop --help | Out-Null; Check 'hakkas-desktop' ($LASTEXITCODE -eq 0)

$conf = "$env:APPDATA\hakkas-desktop"
New-Item -ItemType Directory -Force $conf | Out-Null
'only-for-this-machine' | hakkas --confdir $conf user add admin --role admin
Check 'a user' ((hakkas --confdir $conf user list) -eq 'admin admin')

$desktop = Start-Process "$app\bin\hakkas-desktop.exe" '--info --no-browser' -PassThru
$null = $desktop.Handle      # or its exit code is not kept
Wait 'it runs' 60 { (Test-Path "$conf\running.json") -or $desktop.HasExited }
Get-Content "$conf\running.json"
Get-Content "$conf\hakkas.json" | Select-String -NotMatch secret
Check 'the editor' ((Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8080/).Content -match '<div id="app"')
Check 'the emulator' ((Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8090/).StatusCode -eq 200)
Check 'the example' ((Get-ChildItem "$env:LOCALAPPDATA\hakkas-desktop\graphs").Count -eq 1)

# Ctrl+C in its window, from a program that joins that console for it.
$send = @'
Add-Type -Namespace W -Name C -MemberDefinition '
[DllImport("kernel32.dll")] public static extern bool FreeConsole();
[DllImport("kernel32.dll")] public static extern bool AttachConsole(uint pid);
[DllImport("kernel32.dll")] public static extern bool SetConsoleCtrlHandler(System.IntPtr h, bool add);
[DllImport("kernel32.dll")] public static extern bool GenerateConsoleCtrlEvent(uint e, uint group);'
$r = @([W.C]::FreeConsole())
$r += [W.C]::AttachConsole(PID)
$r += [W.C]::SetConsoleCtrlHandler([IntPtr]::Zero, $true)
$r += [W.C]::GenerateConsoleCtrlEvent(0, 0)
Start-Sleep 1
"sent: $r" | Set-Content build\ctrl-c.log
'@ -creplace 'PID', $desktop.Id
Set-Content build\ctrl-c.ps1 $send
Start-Process powershell '-NoProfile -ExecutionPolicy Bypass -File build\ctrl-c.ps1' -Wait -WindowStyle Hidden
Get-Content build\ctrl-c.log
Start-Sleep 5
Get-Process hakkas*, node, colibri-emulator -ErrorAction SilentlyContinue | Format-Table Id, ProcessName | Out-String
Wait 'Ctrl+C stops all of it' 15 { $desktop.HasExited -and -not (Get-Process hakkas -ErrorAction SilentlyContinue) }
Check 'cleanly' (($desktop.ExitCode -eq 0) -and -not (Test-Path "$conf\running.json"))

$p = Start-Process "$app\unins000.exe" '/VERYSILENT /SUPPRESSMSGBOXES' -Wait -PassThru
Wait 'removing it' 20 { -not (Test-Path "$app\bin") }
Check 'out of the PATH' ([Environment]::GetEnvironmentVariable('Path', 'User') -notlike "*$app*")
Check "the user's files stay" (Test-Path "$conf\users.json")
