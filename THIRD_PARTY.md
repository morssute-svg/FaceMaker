# FaceMakerV0.0.1 第三方说明

本仓库提供应用源码和构建说明。下列资源和运行环境由使用者另行取得，各自的许可仍然适用。

| 项目 | 来源、许可和用途 |
| --- | --- |
| Human Base Meshes v1.4.1 | Blender Studio and community contributions 制作，见 [Blender Demo Files](https://www.blender.org/download/demo-files/#assets) 与 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)。构建读取 `GEO-head_animation_realistic` 网格的几何数据。[提取范围与校验值](sources/README.md) |
| Blender 4.5.18 LTS | [Blender 官方许可](https://www.blender.org/about/license/)及[脚本发布说明](https://www.blender.org/support/faq/)。Blender 使用 GNU GPL。构建、模板视图和精修脚本调用 `bpy`、`mathutils` 和 Cycles。仓库不附带 Blender 二进制程序或其库。 |
| NumPy | Blender 运行环境提供。用于几何运算、数组读写和检查，见 [NumPy 的 BSD 许可](https://numpy.org/doc/stable/license.html)。 |
| CPython | 首次提取使用标准库。见 [Python 许可和致谢](https://docs.python.org/3/license.html)。 |
| Node.js | 校验工具使用内置模块。见 [Node.js 许可及所含组件的声明](https://github.com/nodejs/node/blob/main/LICENSE)。 |

浏览器、Windows PowerShell、.NET、系统字体和视频解码器由本机提供。工作台使用浏览器原生 WebGL、内联 SVG 和系统字体，无需外部字体、图标包或在线模型服务。

CC0 说明仅针对所列来源网格。使用者导入的照片、视频及其涉及的肖像和隐私权益由使用者另行确认。
