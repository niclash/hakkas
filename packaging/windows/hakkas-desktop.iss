; SPDX-License-Identifier: GPL-2.0-only
; The installer for Windows, made by packaging/windows/build.sh. For the user who runs it, without
; administrator's rights; or for all users, which the installer asks.
[Setup]
AppId={{4B0E7C52-8D0B-4F55-9B0F-6E1C3A9D27F4}
AppName=Hakkas Desktop
AppVersion={#Version}
VersionInfoVersion={#Numbers}
AppPublisher=CurrentMakers
AppPublisherURL=https://currentmakers.com/
DefaultDirName={autopf}\Hakkas Desktop
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog commandline
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.18362
LicenseFile={#Stage}\share\doc\hakkas-desktop\LICENSE
SetupIconFile=hakkas-desktop.ico
UninstallDisplayIcon={app}\bin\hakkas-desktop.exe
ChangesEnvironment=yes
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
OutputDir={#Out}
OutputBaseFilename=hakkas-desktop-{#Version}-x86_64

[Tasks]
Name: desktopicon; Description: "{cm:CreateDesktopIcon}"; Flags: unchecked

[InstallDelete]
; An earlier version's files, whose names may have changed.
Type: filesandordirs; Name: "{app}\lib"
Type: filesandordirs; Name: "{app}\share"

[Files]
Source: "{#Stage}\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion

[Icons]
Name: "{autoprograms}\Hakkas Desktop"; Filename: "{app}\bin\hakkas-desktop.exe"; WorkingDir: "{%USERPROFILE}"
Name: "{autodesktop}\Hakkas Desktop"; Filename: "{app}\bin\hakkas-desktop.exe"; WorkingDir: "{%USERPROFILE}"; Tasks: desktopicon

[Run]
Filename: "{app}\bin\hakkas-desktop.exe"; Description: "{cm:LaunchProgram,Hakkas Desktop}"; Flags: nowait postinstall skipifsilent unchecked

[Code]
// The commands' directory in the user's PATH, or in everyone's.
const
  UserKey = 'Environment';
  AllKey = 'SYSTEM\CurrentControlSet\Control\Session Manager\Environment';

function Root: Integer;
begin
  if IsAdminInstallMode then Result := HKEY_LOCAL_MACHINE else Result := HKEY_CURRENT_USER;
end;

function Key: String;
begin
  if IsAdminInstallMode then Result := AllKey else Result := UserKey;
end;

procedure SetInPath(Present: Boolean);
var
  Paths, Bin: String;
  At: Integer;
begin
  Bin := ExpandConstant('{app}\bin');
  if not RegQueryStringValue(Root, Key, 'Path', Paths) then
    Paths := '';
  At := Pos(';' + Uppercase(Bin) + ';', ';' + Uppercase(Paths) + ';');
  if Present and (At = 0) then
  begin
    if (Paths <> '') and (Copy(Paths, Length(Paths), 1) <> ';') then
      Paths := Paths + ';';
    RegWriteExpandStringValue(Root, Key, 'Path', Paths + Bin);
  end
  else if not Present and (At > 0) then
  begin
    Delete(Paths, At, Length(Bin) + 1);
    RegWriteExpandStringValue(Root, Key, 'Path', Paths);
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then SetInPath(True);
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then SetInPath(False);
end;
