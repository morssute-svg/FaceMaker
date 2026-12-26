# FaceMakerV0.0.1

FaceMaker 是一款中文离线三维捏脸工具。可以直接拖动滑块，也可以用一张正脸照、多角度照片或一段转头视频辅助拟合。工作台在浏览器里实时预览，Blender 负责生成底模、离线精修和导出可编辑表情工程。

**这是 [V0.0.1](VERSION) 的源码。首次启动前需要在本机生成 `studio/model.js`。** 仓库不附带 Blender、头模数据、照片或渲染作品。完成一次构建后，日常捏脸只需用浏览器打开本地页面。

## 能做什么

- 调整 92 项形态、50 项外观和 21 项表情。可切换预设、调整灯光、对比前后、撤销和重做。
- 在本机校对五官和轮廓点，用单张照片或多个视角生成可继续编辑的脸型。
- 保存第 5 版 `.facemaker.json` 参数文件，支持读取第 1 至 4 版作品。
- 导出静态精修包或表情包，在 Blender 中生成 PNG 和可编辑的 `.blend` 工程。

## 准备环境

以下步骤适用于 **Windows x64**，在项目根目录的 Windows PowerShell 中执行。请将源码放在可写的本地目录。其他平台的构建和启动脚本未经验证。

| 依赖 | 用途 |
| --- | --- |
| [Node.js](https://nodejs.org/en/download) 24 | 运行校验脚本和 Windows 启动器，只用内置模块，无需 `npm install` |
| [CPython](https://www.python.org/downloads/windows/) 3.14 | 首次从官方底模归档提取几何，使用标准库 `compression.zstd` |
| [Blender 4.5.18 LTS Windows x64 ZIP](https://download.blender.org/release/Blender4.5/blender-4.5.18-windows-x64.zip) | 首次生成网页模型及后续精修，使用随附的 Python、NumPy 和 Blender API |
| [Human Base Meshes v1.4.1 ZIP](https://download.blender.org/demo/asset-bundles/human-base-meshes/human-base-meshes-bundle-v1.4.1.zip) | 提供 CC0 通用头颈几何，保留 ZIP 原样即可 |
| 支持 WebGL 的 Edge 或 Chrome | 打开工作台。视频格式支持情况取决于浏览器和系统解码器 |

## 首次构建

**1. 准备两个 ZIP。** 下载上表的两个官方 ZIP，在项目根目录新建 `.runtime` 文件夹并将 ZIP 按原名放入。先核对版本和 Blender 压缩包。

```powershell
node --version
python --version
node scripts/check.cjs
node scripts/check.cjs --archive
```

只检查源码时出现 `Model not built.` 属于正常情况。压缩包校验应显示 `Blender ZIP verified.`。可对照 [Blender 官方摘要](https://download.blender.org/release/Blender4.5/blender-4.5.18.sha256) 和 [项目清单](scripts/assets.json)。若校验失败，请停止并检查版本或下载是否完整。

**2. 解压 Blender 并提取头模。** 仅在首次配置时执行。解压后应有 `.runtime\blender-4.5.18-windows-x64\blender.exe`。如果系统使用 Python 启动器，可以将 `python` 换成 `py -3.14`。

```powershell
Expand-Archive -LiteralPath .\.runtime\blender-4.5.18-windows-x64.zip -DestinationPath .\.runtime
node scripts/check.cjs --runtime
python scripts/extract.py .\.runtime\human-base-meshes-bundle-v1.4.1.zip
node scripts/check.cjs --inputs
```

提取脚本校验 ZIP、内部文件和几何数据，只读取顶点和面索引，生成 `sources/head.json.gz`。已存在时会停止，可直接用 `--inputs` 复核。详见[头模来源与摘要](sources/README.md)。Blender 主程序的摘要只覆盖可执行文件，请使用完整、可信的官方解压目录。

**3. 构建工作台并启动。** 输入就绪后，以下过程可离线完成。

```powershell
.\scripts\export-studio.cmd --export
node scripts/check.cjs --model
.\开始捏脸.cmd
```

构建会在 `work/session-*` 生成中性模板、示例工程和检查结果，校验通过后才新建 `studio/model.js`。每次保存 `.blend` 的文件摘要可能不同。校验脚本会核对本次模板摘要，再将模型中的这一项还原为版本基准值进行整文件比对，其余字节必须与 V0.0.1 一致。已有模型不会被覆盖。

若已有完整的同版 Blender，可在当前 PowerShell 会话将 `$env:FM_BLENDER` 设为可信的 `blender.exe` 绝对路径供构建使用，主程序摘要仍须匹配。精修入口与 `--runtime` 检查固定使用上述 `.runtime` 目录。

## 开始使用

构建成功后可双击 [开始捏脸.cmd](开始捏脸.cmd)，也可直接在浏览器打开本机的 [studio/index.html](studio/index.html)。先选「预设」，切换「整套」或「只换形态」，拖动眼距和嘴角，再从侧面检查轮廓。点「另存作品」并在浏览器下载记录中确认文件已保存。关闭或刷新页面会丢失未保存的改动。

| 目标 | 工作台操作 | 后续步骤 |
| --- | --- | --- |
| 继续捏脸 | 另存作品 | 用「打开作品」读取 `.facemaker.json` |
| 静态精修 | Blender 精修 | 用 `一键精修.cmd` 选择 `.fmrender` |
| 调整表情工程 | 表情 → 导出可编辑工程 | 用 `生成可编辑工程.cmd` 选择 `.fmexpr` |
| 保色或柔化 | 导出任一种精修包 | 用 `保色肤质精修.cmd` 或 `柔化肤色精修.cmd` 选择文件 |

要直接尝试 Blender 的 12 项基础形态键，可在本次构建目录中打开 `FaceMaker.blend` 或 `examples/FaceMaker-demo.blend`，先另存副本。只需要模板时可运行 `.\scripts\rebuild.cmd --build`，结果另存于 `work/build-*`。只做几何测试时可运行 `python scripts/test_geometry.py`。

详细操作见[工作台使用说明](studio/使用说明.md)、[静态精修](refine/使用说明.md)和[可编辑表情工程](refine/可编辑工程.md)。

## 限制与隐私

- 照片拟合依赖点位、角度、光线与遮挡程度。建议先用放松的正面照片，再增加侧面。估计结果需要人工复核，不能用于身份判断。
- 极端参数组合可能造成局部穿插。实时预览与 Blender 成片会因材质和光照而有差别。表情工程可继续调整 21 项表情，不能还原全部工作台参数。
- 请只使用有权处理的素材。工作台在本机处理图片和视频，浏览器可能保留选取和下载记录。参数、精修包、工程、成片及 `work` 内的缓存都可能包含可识别的造型信息，请妥善保管。
- 启动失败时，先运行 `node scripts/check.cjs --model` 检查模型和本地引用，再检查浏览器的 WebGL 支持。精修失败时核对 `.runtime` 目录、磁盘空间和输入文件类型。精修入口要求本地普通文件。

## 许可与归属

Copyright (c) 2026 morssute-svg

FaceMaker V0.0.1 按文件类型分开许可。完整的[适用范围](LICENSE)如下。

- **所有 Python 脚本**（`*.py`，包括构建、提取、测试、Blender 界面和精修脚本）采用 [GNU GPL 第 3 版或任何后续版本](LICENSES/GPL-3.0-or-later.txt)（`GPL-3.0-or-later`）。
- **其余自有内容**（包括工作台网页、内置图标、参数预设、Node.js 工具、Windows 启动器、PowerShell 脚本和文档）采用 [MIT 许可证](LICENSES/MIT.txt)。

基础几何及外部运行环境的来源、适用许可和使用边界见[第三方说明](THIRD_PARTY.md)。
