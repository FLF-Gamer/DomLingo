# DomLingo 原页译 · Chrome 网页翻译插件，支持 PDF 选区翻译

DomLingo 是一款开源 AI 翻译软件，用你自己配置的模型，把英文网页正文或 PDF 里选中的段落翻译成简体中文。

<a name="domlingo-原页译--chrome-ai-翻译插件"></a><a name="主要功能"></a>

在网页上选中一段英文，右键点 **DomLingo：AI 翻译**，只有这一段会在原处变成中文；不选文字，同一个菜单就会翻译整篇正文。读 PDF 论文时，选中文字再右键，中文显示在侧栏，原文留着对照。

<a name="安装"></a><a name="github-releases"></a>**[下载 Chrome 扩展（ZIP）](https://github.com/FLF-Gamer/DomLingo-Translation/releases/download/v1.0.0/domlingo-chrome-unpacked-1.0.0.zip)** · [安装步骤](docs/guides/getting-started.md#安装-chrome-扩展) · <a name="配置模型"></a>[首次配置模型](docs/guides/getting-started.md#配置模型) · [v1.0.0 更新说明](docs/releases/v1.0.0.md)

## 效果演示

### 选区翻译

选中一段英文，右键点 **DomLingo：AI 翻译**。只有这一段变成中文，上下文保留原文。

![在 Hugging Face 文档中拖选一段英文，打开右键菜单翻译，前后两段仍为英文](docs/images/hugging-face-selection-translation.gif)

### 整页翻译

打开插件，点 **翻译当前页面**。标题和正文在原处变成中文，向下滚动就能接着读。

![在 DomLingo 弹窗中点击翻译当前页面，Hugging Face 文档的标题、段落和列表原位变成中文](docs/images/hugging-face-page-translation.gif)

演示页面：[Hugging Face Hub 文档](https://huggingface.co/docs/hub/index)。动图使用固定示例译文，等待时间已压缩。

## 使用指南

<a name="项目文档"></a>

- [安装、更新与模型配置](docs/guides/getting-started.md) · <a name="从源码安装最新开发版本"></a>[从源码安装](docs/guides/getting-started.md#从源码安装)
- <a name="翻译网页"></a>[网页翻译图解](docs/guides/web-translation.md)：整页、选区、停止、重试与恢复原文。
- <a name="pdf-选区翻译"></a>[PDF 选区翻译图解](docs/guides/pdf-translation.md)：在 Chrome 侧栏看选段译文，或在独立阅读器中矩形框选。
- <a name="常见问题"></a>[常见问题](docs/guides/faq.md) · <a name="支持范围与已知限制"></a>[支持范围](docs/guides/faq.md#支持范围与已知限制) · <a name="隐私与安全"></a>[数据与隐私](docs/guides/faq.md#隐私与安全)

<details>
<summary>按具体操作或问题查找</summary>

网页：<a name="模式一整页翻译" href="docs/guides/web-translation.md#模式一整页翻译">翻译整页正文</a> · <a name="模式二选区翻译" href="docs/guides/web-translation.md#模式二选区翻译">只翻译选区</a> · <a name="停止重试与恢复原文" href="docs/guides/web-translation.md#停止重试与恢复原文">停止、重试与恢复原文</a>

PDF：<a name="在-chrome-自带的-pdf-阅读器中翻译" href="docs/guides/pdf-translation.md#在-chrome-自带的-pdf-阅读器中翻译">在浏览器侧栏查看译文</a> · <a name="在-pdf-框选阅读器中翻译" href="docs/guides/pdf-translation.md#在-pdf-框选阅读器中翻译">矩形框选</a> · <a name="支持的-pdf-文件" href="docs/guides/pdf-translation.md#支持的-pdf-文件">支持的文件</a>

- <a name="domlingo-免费吗需要注册账号吗" href="docs/guides/faq.md#domlingo-免费吗需要注册账号吗">模型收费吗？需要账号吗？</a>
- <a name="可以只翻译选中的文字不翻译整页吗" href="docs/guides/faq.md#可以只翻译选中的文字不翻译整页吗">怎样只翻译选中的文字？</a>
- <a name="pdf-翻译能保留排版并导出文件吗" href="docs/guides/faq.md#pdf-翻译能保留排版并导出文件吗">能导出翻译后的 PDF 吗？</a>
- <a name="为什么翻译当前页面不可用" href="docs/guides/faq.md#为什么翻译当前页面不可用">为什么翻译按钮不可用？</a>
- <a name="为什么翻译长时间停在某个数字" href="docs/guides/faq.md#为什么翻译长时间停在某个数字">为什么翻译进度不动了？</a>
- <a name="为什么有些内容没有翻译" href="docs/guides/faq.md#为什么有些内容没有翻译">为什么有些段落还是原文？</a>
- <a name="网页正文会发送到哪里" href="docs/guides/faq.md#网页正文会发送到哪里">选中的文字发给谁？</a>

</details>

<a name="开发与贡献"></a>[反馈问题](https://github.com/FLF-Gamer/DomLingo-Translation/issues) · [贡献指南](CONTRIBUTING.md) · [安全问题](SECURITY.md) · [版本记录](CHANGELOG.md) · <a name="开源协议"></a>[Apache License 2.0](LICENSE)

[![CI](https://github.com/FLF-Gamer/DomLingo-Translation/actions/workflows/ci.yml/badge.svg)](https://github.com/FLF-Gamer/DomLingo-Translation/actions/workflows/ci.yml)
[![当前版本](https://img.shields.io/badge/版本-v1.0.0-blue)](https://github.com/FLF-Gamer/DomLingo-Translation/releases/tag/v1.0.0)
