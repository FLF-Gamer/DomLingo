# DomLingo 图标

`domlingo-icon.png` 是图标源图。深靛蓝色圆角方块上，左上和右下的浅紫色角标框住白色「文」字，表示在原文位置翻译。圆角以外为透明背景。

`public/icons/` 提供 `16 × 16`、`32 × 32`、`48 × 48` 和 `128 × 128` 四种尺寸的 PNG。Chrome 工具栏、扩展管理页、弹窗、设置页标签和 PDF 翻译界面使用同一套图标。

## 导出尺寸

源图保留透明度，使用 macOS 自带的 `sips` 等比缩小，不重绘内容。在仓库根目录执行：

```bash
for size in 16 32 48 128; do
  sips -z "$size" "$size" assets/branding/domlingo-icon.png --out "public/icons/icon-$size.png"
done
```

`pnpm build` 将这些文件复制到 `.output/chrome-mv3/icons/`。端到端构建检查会验证 Manifest 路径、PNG 格式和各尺寸。
