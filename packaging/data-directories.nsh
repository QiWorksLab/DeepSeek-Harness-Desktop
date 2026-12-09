; Optional independent data roots. The install root stores only the path map.
!include "LogicLib.nsh"
!include "nsDialogs.nsh"

Var DshDataCustom
Var DshDataPlugins
Var DshDataWorkspace
Var DshDataConfig
Var DshDataCheckbox
Var DshDataPluginsEdit
Var DshDataWorkspaceEdit
Var DshDataConfigEdit
Var DshDataPluginsBrowse
Var DshDataWorkspaceBrowse
Var DshDataConfigBrowse
Var DshDataPluginsLabel
Var DshDataWorkspaceLabel
Var DshDataConfigLabel

Function InstallerDataDirectories
  ${If} ${isUpdated}
    Abort
  ${EndIf}
  StrCpy $DshDataPlugins "$INSTDIR\Data\Plugins"
  StrCpy $DshDataWorkspace "$INSTDIR\Data\Workspace"
  StrCpy $DshDataConfig "$INSTDIR\Data\Config"
  StrCpy $DshDataCustom "0"
  IfFileExists "$INSTDIR\install-paths.ini" dshLoadRootPaths dshLoadDataPaths
dshLoadRootPaths:
  ReadINIStr $DshDataCustom "$INSTDIR\install-paths.ini" "paths" "custom"
  ReadINIStr $DshDataPlugins "$INSTDIR\install-paths.ini" "paths" "plugins"
  ReadINIStr $DshDataWorkspace "$INSTDIR\install-paths.ini" "paths" "workspace"
  ReadINIStr $DshDataConfig "$INSTDIR\install-paths.ini" "paths" "config"
  Goto dshPathsLoaded
dshLoadDataPaths:
  IfFileExists "$INSTDIR\Data\install-paths.ini" 0 dshPathsLoaded
  ReadINIStr $DshDataCustom "$INSTDIR\Data\install-paths.ini" "paths" "custom"
  ReadINIStr $DshDataPlugins "$INSTDIR\Data\install-paths.ini" "paths" "plugins"
  ReadINIStr $DshDataWorkspace "$INSTDIR\Data\install-paths.ini" "paths" "workspace"
  ReadINIStr $DshDataConfig "$INSTDIR\Data\install-paths.ini" "paths" "config"
dshPathsLoaded:
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  ${NSD_CreateLabel} 0 0 100% 24u "数据存放位置"
  Pop $0
  ${NSD_CreateCheckbox} 0 32u 100% 18u "自定义数据存放位置"
  Pop $DshDataCheckbox
  ${If} $DshDataCustom == "1"
    ${NSD_Check} $DshDataCheckbox
  ${EndIf}
  ${NSD_CreateLabel} 0 62u 100% 16u "插件目录"
  Pop $DshDataPluginsLabel
  ${NSD_CreateText} 0 80u 78% 22u "$DshDataPlugins"
  Pop $DshDataPluginsEdit
  ${NSD_CreateButton} 80% 80u 20% 22u "浏览..."
  Pop $DshDataPluginsBrowse
  ${NSD_OnClick} $DshDataPluginsBrowse InstallerBrowsePlugins
  ${NSD_CreateLabel} 0 112u 100% 16u "工作区目录"
  Pop $DshDataWorkspaceLabel
  ${NSD_CreateText} 0 130u 78% 22u "$DshDataWorkspace"
  Pop $DshDataWorkspaceEdit
  ${NSD_CreateButton} 80% 130u 20% 22u "浏览..."
  Pop $DshDataWorkspaceBrowse
  ${NSD_OnClick} $DshDataWorkspaceBrowse InstallerBrowseWorkspace
  ${NSD_CreateLabel} 0 162u 100% 16u "配置文件目录"
  Pop $DshDataConfigLabel
  ${NSD_CreateText} 0 180u 78% 22u "$DshDataConfig"
  Pop $DshDataConfigEdit
  ${NSD_CreateButton} 80% 180u 20% 22u "浏览..."
  Pop $DshDataConfigBrowse
  ${NSD_OnClick} $DshDataConfigBrowse InstallerBrowseConfig
  ${NSD_OnClick} $DshDataCheckbox InstallerToggleDataPaths
  Call InstallerRenderDataPaths
  nsDialogs::Show
FunctionEnd

Function InstallerToggleDataPaths
  Pop $0
  Call InstallerRenderDataPaths
FunctionEnd

Function InstallerRenderDataPaths
  ${NSD_GetState} $DshDataCheckbox $DshDataCustom
  ${If} $DshDataCustom == ${BST_CHECKED}
    ShowWindow $DshDataPluginsLabel 5
    ShowWindow $DshDataWorkspaceLabel 5
    ShowWindow $DshDataConfigLabel 5
    ShowWindow $DshDataPluginsEdit 5
    ShowWindow $DshDataWorkspaceEdit 5
    ShowWindow $DshDataConfigEdit 5
    ShowWindow $DshDataPluginsBrowse 5
    ShowWindow $DshDataWorkspaceBrowse 5
    ShowWindow $DshDataConfigBrowse 5
  ${Else}
    ShowWindow $DshDataPluginsLabel 0
    ShowWindow $DshDataWorkspaceLabel 0
    ShowWindow $DshDataConfigLabel 0
    ShowWindow $DshDataPluginsEdit 0
    ShowWindow $DshDataWorkspaceEdit 0
    ShowWindow $DshDataConfigEdit 0
    ShowWindow $DshDataPluginsBrowse 0
    ShowWindow $DshDataWorkspaceBrowse 0
    ShowWindow $DshDataConfigBrowse 0
  ${EndIf}
FunctionEnd

Function InstallerBrowsePlugins
  Pop $0
  nsDialogs::SelectFolderDialog "选择插件目录" "$DshDataPlugins"
  Pop $0
  ${If} $0 != error
    ${NSD_SetText} $DshDataPluginsEdit "$0"
  ${EndIf}
FunctionEnd

Function InstallerBrowseWorkspace
  Pop $0
  nsDialogs::SelectFolderDialog "选择工作区目录" "$DshDataWorkspace"
  Pop $0
  ${If} $0 != error
    ${NSD_SetText} $DshDataWorkspaceEdit "$0"
  ${EndIf}
FunctionEnd

Function InstallerBrowseConfig
  Pop $0
  nsDialogs::SelectFolderDialog "选择配置文件目录" "$DshDataConfig"
  Pop $0
  ${If} $0 != error
    ${NSD_SetText} $DshDataConfigEdit "$0"
  ${EndIf}
FunctionEnd

Function InstallerDataDirectoriesLeave
  ${NSD_GetState} $DshDataCheckbox $DshDataCustom
  ${If} $DshDataCustom == ${BST_CHECKED}
    StrCpy $DshDataCustom "1"
    ${NSD_GetText} $DshDataPluginsEdit $DshDataPlugins
    ${NSD_GetText} $DshDataWorkspaceEdit $DshDataWorkspace
    ${NSD_GetText} $DshDataConfigEdit $DshDataConfig
    ${If} $DshDataPlugins == ""
    ${OrIf} $DshDataWorkspace == ""
    ${OrIf} $DshDataConfig == ""
      MessageBox MB_OK|MB_ICONEXCLAMATION "三个目录都必须填写。"
      Abort
    ${EndIf}
  ${Else}
    StrCpy $DshDataCustom "0"
    StrCpy $DshDataPlugins "$INSTDIR\Data\Plugins"
    StrCpy $DshDataWorkspace "$INSTDIR\Data\Workspace"
    StrCpy $DshDataConfig "$INSTDIR\Data\Config"
  ${EndIf}
  CreateDirectory "$INSTDIR\Data"
  ClearErrors
  WriteINIStr "$PLUGINSDIR\install-paths.ini" "paths" "custom" "$DshDataCustom"
  WriteINIStr "$PLUGINSDIR\install-paths.ini" "paths" "plugins" "$DshDataPlugins"
  WriteINIStr "$PLUGINSDIR\install-paths.ini" "paths" "workspace" "$DshDataWorkspace"
  WriteINIStr "$PLUGINSDIR\install-paths.ini" "paths" "config" "$DshDataConfig"
  CopyFiles /SILENT "$PLUGINSDIR\install-paths.ini" "$INSTDIR\Data\install-paths.ini"
  ${If} ${Errors}
    MessageBox MB_OK|MB_ICONEXCLAMATION "无法保存数据目录配置。"
    Abort
  ${EndIf}
FunctionEnd
