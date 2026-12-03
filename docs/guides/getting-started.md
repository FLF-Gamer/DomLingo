# 安装与模型配置

[返回首页](../../README.md) · [网页翻译](web-translation.md) · [PDF 选区翻译](pdf-translation.md)

## 安装 Chrome 扩展

使用 Google Chrome 116 或更新版本。从 [GitHub Releases](https://github.com/FLF-Gamer/DomLingo-Translation/releases) 下载对应版本的 `domlingo-chrome-unpacked-<版本>.zip`。这是可直接加载的扩展包，不是 `Source code` 源码包。

1. 解压 ZIP，保留解压后的文件夹。
2. 在 Chrome 地址栏打开 `chrome://extensions`，开启右上角的**开发者模式**。
3. 点击**加载已解压的扩展程序**，选择包含 `manifest.json` 的文件夹。
4. 点击 Chrome 工具栏上的 DomLingo 图标，按下方步骤配置模型。

<img src="../../public/icons/icon-128.png" width="36" height="36" alt="Chrome 工具栏中的 DomLingo 图标" />

可用下载页随附的 `SHA256SUMS` 校验 ZIP。GitHub 下载版需要手动更新：将新版解压到原来加载的扩展目录，再到 `chrome://extensions` 点击 DomLingo 的**重新加载**。无需先卸载。

## 配置模型

DomLingo 使用你自己的模型服务。可以选择 DeepSeek、OpenAI、OpenRouter、硅基流动、本机 Ollama 或其他兼容 OpenAI API 的服务。预设只填写常用地址和示例字段，不附带公共 API Key 或额度；实际可用的模型名称、费用和数据处理规则以服务商为准。

1. 点击 DomLingo 图标，再点弹窗右上角的齿轮打开设置。选择服务预设，或选择**自定义 OpenAI-compatible**。
2. 检查 API 地址，填写 API Key 和模型名称。本地 Ollama 等无需鉴权的服务可以不填 API Key。远程地址必须使用 HTTPS；本机服务可用 `http://localhost` 或 `http://127.0.0.1`。
3. 并发请求数默认 `10`，可设为任意正整数，对单次网页或 PDF 翻译生效。实际并发不超过待译批次数；若模型服务限流，可调低并发。
4. 点击**测试连接并保存**。Chrome 询问模型 API 域名权限时，确认授权。

![模型设置：服务预设、API 地址、API Key、模型名称和连接测试](../images/model-settings.png)

图中 API Key 为空。测试成功后，设置页会显示服务支持的输出模式：JSON Schema、JSON Mode 或普通 Prompt。回到英文网页或 PDF，就可以从右键菜单开始翻译。

## 从源码安装

准备 Node.js 22 或更高版本和 pnpm 11，然后构建扩展：

```bash
git clone https://github.com/FLF-Gamer/DomLingo-Translation.git
cd DomLingo-Translation
pnpm install --frozen-lockfile
pnpm build
```

在 `chrome://extensions` 开启**开发者模式**，点击**加载已解压的扩展程序**，选择仓库内的 `.output/chrome-mv3/`。更新源码后，重新执行 `pnpm build` 并在扩展管理页点击**重新加载**。

macOS 默认隐藏 `.output`。在选择目录的窗口按 `Command + Shift + .` 可显示隐藏文件，或按 `Command + Shift + G` 输入目录的完整路径。开发构建和检查命令见[贡献指南](../../CONTRIBUTING.md#本地开发)。
