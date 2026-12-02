# 文档配图说明

## 图像来源

- `claude-code-selection-demo.gif`：[Claude Code 公开官网](https://claude.com/product/claude-code)上的选区翻译操作截图剪辑，展示选中文字、右键翻译和原位显示译文。动图为 1440 × 900、约 11 秒，等待时间已压缩。
- `model-settings.png`：本地构建产物中的实际设置界面，使用空的演示存储，API Key 为空。
- `page-context-menu.png`：真实 Chrome 的整页翻译右键菜单，未选中文字，高亮 DomLingo 菜单项。
- `selection-context-menu.png`：真实 Chrome 的选区翻译右键菜单，保留英文段落的选区高亮，同时高亮 DomLingo 菜单项。
- `page-translation.png` 和 `selection-translation.png`：实际打包后的 Content Script 在本地示例页中运行的结果；模型响应为固定测试数据，没有调用真实模型。
- `pdf-region-translation.png`：实际 PDF 框选阅读器的界面，使用项目内的示例 PDF 与固定演示译文；不包含个人文件、账号或浏览器界面。

## 官网演示动图

[首页的效果演示](../../README.md#效果演示)直接引用本目录的 `claude-code-selection-demo.gif`。其他配图分别用于[安装与模型配置](../guides/getting-started.md)、[网页翻译](../guides/web-translation.md)和[PDF 选区翻译](../guides/pdf-translation.md)。

更新动图时，使用公开网页，保留清晰的选区高亮、真实右键入口和翻译结果。若剪辑等待过程，应在 README 中保留说明，不将演示时长当作固定翻译速度。导出后检查完整循环，确认画面没有账号、浏览器顶部或模型密钥。

`pnpm docs:screenshots` 不会覆盖官网演示动图。

## 更新设置与结果图

在仓库根目录运行：

```bash
pnpm docs:screenshots
```

该命令更新设置图和两张结果图，不覆盖真实 Chrome 菜单操作图。它使用隔离的浏览器环境，所有页面请求均由本地文件或演示响应满足，不读取浏览器个人数据。

## 更新真实右键操作图

原生 Chrome 右键菜单不属于网页 DOM，普通 `page.screenshot()` 无法完整截取，不能用伪造的 HTML 菜单冒充。

1. 在 Chrome 中重新加载当前本地 DomLingo 构建。
2. 用仅绑定 `127.0.0.1` 的静态服务打开 [操作示例页](../demo/translation.html)。仅公开 `docs/demo/`，不要公开整个工作区。
3. 选区模式：拖选第二段完整英文，在选区内点击右键，将焦点移到“DomLingo：AI 翻译”，但不要执行。
4. 整页模式：打开相同 URL 并附加 `?mode=page`；点击空白处清除选择后，右键并高亮同一菜单项。
5. 只保存示例文章及原生菜单的裁剪区域；不要输出或保存完整浏览器窗口截图。
6. 检查图片中选区是否明显、菜单名称是否清晰，并确认没有个人信息后再引用。

## 隐私要求

- 静态操作图和结果图只使用项目编写的本地示例内容；官网演示动图只使用公开网页，不使用个人浏览内容。
- 排除整个浏览器顶部，包括头像、账号、地址栏、标签页和书签栏。
- 不展示扩展设置中的 API Key，不打开账号或设备相关子菜单。
- 不保存完整窗口图或浏览器 Profile；只保留已经裁剪检查的结果。
- 页面网址、浏览器尺寸和操作系统不同会影响菜单布局，更新时必须重新检查裁剪范围，不可盲用旧坐标。
