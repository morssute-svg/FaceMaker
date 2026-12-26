# 头模来源与许可

基础几何选自 [Blender 官方 Demo Files 的 Human Base Meshes v1.4.1](https://www.blender.org/download/demo-files/#assets)。页面将该资源标为 CC0，作者为 Blender Studio and community contributions。[官方资源目录](https://download.blender.org/demo/asset-bundles/human-base-meshes/) 提供固定版本，[CC0 1.0 说明](https://creativecommons.org/publicdomain/zero/1.0/) 可查许可条款。这里的 CC0 标注只针对来源头模。

- [官方 ZIP](https://download.blender.org/demo/asset-bundles/human-base-meshes/human-base-meshes-bundle-v1.4.1.zip) 大小为 50,643,039 字节，下载后本地测得 SHA-256 为 `811f43accbb31a88266d932f8f5563b2d13586fca0ba2693aad1f5fe582b3515`。
- 归档内的 `human-base-meshes-bundle-v1.4.1/human_base_meshes_bundle.blend` 大小为 49,420,489 字节，解压 ZIP 后、解码 Zstandard 前测得 SHA-256 为 `3c121505651140ceb4d69fd1d8923f7788ffadd81672f5be14845a5f2c75c137`。这两个摘要用于复现时辨认输入。
- 采用网格 `GEO-head_animation_realistic`，带有眼眶和唇周环线的通用写实成人头颈。选用动画版便于连续调形。仅读取位置、面偏移及顶点索引。将原物体缩放 0.9 计入尺寸，用毫米保存，坐标原点移至双眼间附近。共 3,242 个顶点、3,234 个面。未导入原场景、脚本、驱动、贴图、资产库或其他角色。
- `head.json.gz` 是两组数组，分别为 XYZ 坐标和从 0 开始的面顶点索引。解压内容 SHA-256 为 `ae77ee183f2dbf78464efe39f448be212f594ec0309830165d2c5d9a6c4346b1`。眼球网格、分色、局部位移和灯光在本项目内生成。
- 从源码首次构建前，按[构建说明](../README.md)用 CPython 3.14 提取上述几何。脚本只处理摘要匹配的 ZIP，直接解析数据，不运行归档中的脚本。若输出已存在，脚本会停止。后续构建可复用已核验的几何文件。
