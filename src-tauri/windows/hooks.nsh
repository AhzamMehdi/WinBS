; Installer hooks, inserted by Tauri's NSIS template
; (bundle > windows > nsis > installerHooks in tauri.conf.json).
;
; Adds "Scan with WinBS" to File Explorer's right-click menu for folders, the empty space
; inside a folder, and drives. On Windows 11 it is under "Show more options". The menu
; starts WinBS with `--scan <folder>` (src/launch.rs). SHCTX is HKCU for the default
; per-user install.

!macro WINBS_SCAN_VERB CLASS ARG
  WriteRegStr SHCTX "Software\Classes\${CLASS}\shell\WinBS" "" "Scan with WinBS"
  WriteRegStr SHCTX "Software\Classes\${CLASS}\shell\WinBS" "Icon" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
  WriteRegStr SHCTX "Software\Classes\${CLASS}\shell\WinBS\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" --scan $\"${ARG}$\""
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro WINBS_SCAN_VERB "Directory" "%1"
  !insertmacro WINBS_SCAN_VERB "Directory\Background" "%V"
  !insertmacro WINBS_SCAN_VERB "Drive" "%1"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; An update runs the old uninstaller with /UPDATE: keep the menu then.
  ${If} $UpdateMode <> 1
    DeleteRegKey SHCTX "Software\Classes\Directory\shell\WinBS"
    DeleteRegKey SHCTX "Software\Classes\Directory\Background\shell\WinBS"
    DeleteRegKey SHCTX "Software\Classes\Drive\shell\WinBS"
  ${EndIf}
!macroend
