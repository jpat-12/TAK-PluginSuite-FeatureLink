; FeatureLink for TAKX - one-file Windows installer (NSIS 3).
;
; TAKX has no in-app "import a plugin package" feature: per the TAKX 5.8 SDK a plugin is a jar in
; <TAKX install>\plugins, and since TAKX 5.7 every app found there is installed automatically.
; This installer finds the TAKX folder, swaps in the FeatureLink jar, and registers an
; uninstaller in Windows "Installed apps".
;
; Build: makensis -DVERSION=<version> -DJAR=path\to\plugin.featurelink-<version>.jar -DOUTFILE=out.exe FeatureLink-TAKX.nsi
; (gradlew takxInstaller does this when makensis is on the PATH.)

Unicode true
!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"

!ifndef VERSION
  !error "Pass -DVERSION=x.y.z"
!endif
!ifndef JAR
  !error "Pass -DJAR=<plugin jar>"
!endif
!ifndef OUTFILE
  !define OUTFILE "FeatureLink-TAKX-Setup-${VERSION}.exe"
!endif

!define APPNAME "FeatureLink for TAKX"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\FeatureLinkTAKX"
!define UNINST_DIR "$PROGRAMFILES64\FeatureLink for TAKX"

Name "${APPNAME} ${VERSION}"
OutFile "${OUTFILE}"
RequestExecutionLevel admin
InstallDir "$PROGRAMFILES64\TAKX"
ShowInstDetails show
BrandingText "FeatureLink ${VERSION}"
!ifdef ICON
  !define MUI_ICON "${ICON}"
  !define MUI_UNICON "${ICON}"
!endif

!define MUI_DIRECTORYPAGE_TEXT_TOP "Choose your TAKX installation folder (the one that contains the 'plugins' folder). FeatureLink is copied into its plugins folder; any older FeatureLink version there is replaced."
!define MUI_DIRECTORYPAGE_TEXT_DESTINATION "TAKX installation folder"
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE ValidateTakxDir
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "FeatureLink is installed"
!define MUI_FINISHPAGE_TEXT "Restart TAKX if it is open. FeatureLink then appears in TAKX's Plugins panel: select it and click Start (use Config there to start it automatically).$\r$\n$\r$\nArcGIS sign-in opens your browser and returns to http://localhost:51000-51050/callback/."
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Var Found

; Pick a default: a previous install's folder, else the first <ProgramFiles>\TAKX* with a plugins folder.
Function .onInit
  SetRegView 64
  ReadRegStr $0 HKLM "${UNINST_KEY}" "TakxDir"
  ${If} $0 != ""
  ${AndIf} ${FileExists} "$0\plugins\*.*"
    StrCpy $INSTDIR $0
    Return
  ${EndIf}
  StrCpy $Found ""
  FindFirst $1 $2 "$PROGRAMFILES64\TAKX*"
  ${DoWhile} $2 != ""
    ${If} ${FileExists} "$PROGRAMFILES64\$2\plugins\*.*"
      StrCpy $Found "$PROGRAMFILES64\$2"
      ${Break}
    ${EndIf}
    FindNext $1 $2
  ${Loop}
  FindClose $1
  ${If} $Found != ""
    StrCpy $INSTDIR $Found
  ${EndIf}
FunctionEnd

Function ValidateTakxDir
  ${IfNot} ${FileExists} "$INSTDIR\plugins\*.*"
    MessageBox MB_ICONEXCLAMATION|MB_OK "No 'plugins' folder found in:$\r$\n$INSTDIR$\r$\n$\r$\nPick the TAKX installation folder (for example C:\Program Files\TAKX-CIV)."
    Abort
  ${EndIf}
FunctionEnd

Section "FeatureLink"
  SetRegView 64
  ; Only one FeatureLink jar may be in plugins, or TAKX sees two copies of the app.
  Delete "$INSTDIR\plugins\plugin.featurelink-*.jar"
  SetOutPath "$INSTDIR\plugins"
  File "${JAR}"

  CreateDirectory "${UNINST_DIR}"
  WriteUninstaller "${UNINST_DIR}\Uninstall.exe"
  WriteRegStr HKLM "${UNINST_KEY}" "DisplayName" "${APPNAME}"
  WriteRegStr HKLM "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "${UNINST_KEY}" "Publisher" "TAK-PluginSuite-FeatureLink"
  WriteRegStr HKLM "${UNINST_KEY}" "TakxDir" "$INSTDIR"
  WriteRegStr HKLM "${UNINST_KEY}" "UninstallString" '"${UNINST_DIR}\Uninstall.exe"'
  WriteRegDWORD HKLM "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKLM "${UNINST_KEY}" "NoRepair" 1
  DetailPrint "Installed into $INSTDIR\plugins"
SectionEnd

Section "Uninstall"
  SetRegView 64
  ReadRegStr $0 HKLM "${UNINST_KEY}" "TakxDir"
  ${If} $0 != ""
    Delete "$0\plugins\plugin.featurelink-*.jar"
  ${EndIf}
  DeleteRegKey HKLM "${UNINST_KEY}"
  Delete "${UNINST_DIR}\Uninstall.exe"
  RMDir "${UNINST_DIR}"
  ; Settings in %USERPROFILE%\.takx\FeatureLink are left in place.
SectionEnd
