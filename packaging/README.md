# 构建期补丁说明

`prepare.mjs` 只对上游源码做可断言的替换：`replaceOnce` 要求原文恰好出现一次，`copyFileSync` 覆盖的文件保持原有导出。上游一旦改动这些约定，构建会直接失败，而不是静默产出错误的安装包。

## Windows 预览版的插件位置

`desktop-paths.ts` 覆盖上游的 `apps/desktop/src/paths.ts`。安装之后，Desktop profile——也就是所有已安装插件包的 `node_modules`、`.plugin-manager`、`.plugin-market` 状态与 `cordis.patch.yml`——位于安装目录根目录的 `Mods`，而不是 `$DSH_HOME/profiles/desktop`。

- 会话、凭据、附件等不可重建的数据仍留在 `%USERPROFILE%\.dsh-desktop-preview`。
- 判定条件是安装根目录下存在 `resources\app.asar`。单元测试、开发构建与 npm 安装的 `dsh` 没有这个同级目录，仍使用 `$DSH_HOME/profiles/desktop`。
- 安装目录必须可写。预览版按当前用户安装，`Mods` 由首次启动创建。
- `Mods` 随安装目录一起升级、卸载；升级或重装前请自行备份其中的插件与 `cordis.patch.yml`。
