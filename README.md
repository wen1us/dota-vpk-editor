# Dota VPK Editor

Dota2 本地修改工具。它是一个 Windows 11 桌面 GUI，用 VPKEdit CLI 解压和写回 Dota 2 的 `pak01_dir.vpk`，重点处理 `scripts/npc/` 下的本地文本修改。

## 功能

- 自动根据 Steam 根目录定位 Dota 2 默认 VPK 路径：

```text
steamapps\common\dota 2 beta\game\dota\pak01_dir.vpk
```

- 解压 `scripts/npc/` 到所选目录下新建的 `dota-npc-*` 子目录，保留之前的解压和编辑结果。
- 记住上一次选择的 Steam 根目录和解压位置。
- 列出可编辑的 `.txt` 文件，并用 Notepad 打开。
- 只接受当前已成功解压的目录写回；先在临时游戏包上打包、重新解压校验，再替换游戏文件。
- 手动创建 `pak01*.vpk` 备份。
- 从指定备份恢复 `pak01*.vpk`。
- 使用 Animal Island UI 风格界面。
- 内置使用说明、版本说明、开源致谢和协议说明。

## 备份策略

只有点击 **创建备份** 时才会保留长期备份。新备份内含 SHA-256 完整性清单；旧版无清单的备份仍保留，但不能在界面中自动恢复。

保存和恢复前请先退出游戏，并确保 Steam 没在更新或校验。程序先准备并校验临时文件，再替换当前游戏包。替换过程中发生文件错误时，程序会尝试恢复原文件。若程序被强制关闭，或系统报错导致自动回滚不完整，请先保留游戏目录下的 `.dota-vpk-rollback-*`，核对其中和游戏目录内的原 VPK 文件，再继续操作。因为会复制游戏包，请预留额外磁盘空间。

备份目录位于 Dota VPK 目录下：

```text
<Steam>\steamapps\common\dota 2 beta\game\dota\.dota-vpk-editor-backups
```

## 运行

```powershell
npm install
npm start
```

## 打包

```powershell
npm run build:win
```

打包产物会生成在：

```text
dist\Dota VPK Editor 1.0.0.exe
```

## VPKEdit CLI

本项目使用 VPKEdit CLI 处理 VPK 文件。打包时会把 `tools\vpkedit` 作为 extra resources 一起带上。

GUI 默认查找：

```text
tools\vpkedit\vpkeditcli.exe
```

如需从源码归档重新构建 VPKEdit CLI：

```powershell
cd dota-vpk-editor
.\scripts\Build-VPKEditCli.ps1 -SourceArchive "$env:USERPROFILE\VPKEdit-5.0.0.4.tar.gz"
```

## 项目结构

```text
src/main.js              Electron 主进程、IPC、VPKEdit 调用
src/preload.js           安全暴露给渲染进程的 API
src/renderer/            界面 HTML/CSS/JS
src/core.js              路径、备份、文件判断等核心逻辑
test/core.test.js        Node test 测试
tools/vpkedit/           VPKEdit CLI 及运行依赖
build/icon.ico           Windows 应用图标
icon.png                 原始图标
LICENSE                  本软件 MIT License
THIRD_PARTY_NOTICES.md   第三方开源项目致谢与协议说明
```

## 开源协议和致谢

本软件基于 MIT License 开源，见 `LICENSE`。

感谢这些开源项目：

- VPKEdit：用于解压和写回 VPK 文件。VPKEdit 基于 MIT License，许可证见 `tools/vpkedit/LICENSE`。
- Animal Island UI：本软件界面风格参考。Animal Island UI 基于 MIT License。

第三方协议和致谢见 `THIRD_PARTY_NOTICES.md`。
