; Cast Lite for Windows installer (NSIS). Installs for the current user only, so no admin
; prompt: the app goes in %LOCALAPPDATA%\Programs\Cast Lite, with a Start menu shortcut, the
; litecast:// link used by sign-in, and an entry in Settings > Apps for uninstalling.
; Built by build.sh: makensis -DVERSION=x.y.z -DSRC=<build output> -DOUT=<setup.exe> installer.nsi

Unicode true
!include "MUI2.nsh"

!ifndef VERSION
  !define VERSION "0.0.0"
!endif
!define APPNAME "Cast Lite"
!define EXE "CastLite.exe"
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\CastLite"

Name "${APPNAME}"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\Cast Lite"
RequestExecutionLevel user
SetCompressor /SOLID lzma
BrandingText "${APPNAME} ${VERSION}"

VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${APPNAME}"
VIAddVersionKey "FileDescription" "${APPNAME} Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "${APPNAME}"

!define MUI_ICON "AppIcon.ico"
!define MUI_UNICON "AppIcon.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Open Cast Lite"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Section "Install"
  ; An open copy would keep its files locked during an update
  nsExec::Exec 'taskkill /IM "${EXE}"'
  Sleep 800

  SetOutPath "$INSTDIR"
  File "${SRC}\${EXE}"
  File "${SRC}\${EXE}.config"
  File "${SRC}\Microsoft.Web.WebView2.Core.dll"
  File "${SRC}\Microsoft.Web.WebView2.WinForms.dll"
  SetOutPath "$INSTDIR\runtimes\win-x64\native"
  File "${SRC}\runtimes\win-x64\native\WebView2Loader.dll"
  SetOutPath "$INSTDIR\runtimes\win-arm64\native"
  File "${SRC}\runtimes\win-arm64\native\WebView2Loader.dll"
  SetOutPath "$INSTDIR\runtimes\win-x86\native"
  File "${SRC}\runtimes\win-x86\native\WebView2Loader.dll"
  SetOutPath "$INSTDIR"

  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\${APPNAME}.lnk" "$INSTDIR\${EXE}"

  ; litecast:// brings sign-in back from the browser
  WriteRegStr HKCU "Software\Classes\litecast" "" "URL:Cast Lite"
  WriteRegStr HKCU "Software\Classes\litecast" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\litecast\shell\open\command" "" '"$INSTDIR\${EXE}" "%1"'

  WriteRegStr HKCU "${UNINSTKEY}" "DisplayName" "${APPNAME}"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTKEY}" "Publisher" "${APPNAME}"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayIcon" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "${UNINSTKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINSTKEY}" "URLInfoAbout" "https://castlite.app"
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /IM "${EXE}"'
  Sleep 800
  Delete "$SMPROGRAMS\${APPNAME}.lnk"
  RMDir /r "$INSTDIR"
  ; Cookies and sign-in stored by the web view
  RMDir /r "$LOCALAPPDATA\Cast Lite"
  DeleteRegKey HKCU "Software\Classes\litecast"
  DeleteRegKey HKCU "${UNINSTKEY}"
SectionEnd
