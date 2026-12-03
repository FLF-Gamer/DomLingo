# Changelog

All notable changes to DomLingo will be documented in this file.

The project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.0.0] - 2026-12-03

首个 GitHub 正式版。[完整中文更新说明与升级方法](https://github.com/FLF-Gamer/DomLingo-Translation/releases/tag/v1.0.0)。

- 整页翻译自动跟随同页展开、滚动加载和无刷新分页。同一次翻译中，重新打开内容未变的下拉菜单可复用译文。
- 网页及 PDF 长选区支持可调并发，新安装默认 10。减少重复发送的网页上下文；PDF 分批结果按原文顺序显示。
- 从工具栏弹窗查看本机 Token 总量、输入、输出及各模型服务的用量。服务未提供的数字标记为「未返回」；插件不估算费用。
- 工具栏弹窗更紧凑，网页进度条可拖动和展开；更新了插件图标。

## [0.1.0-alpha.2] - 2026-11-18

### Added

- Translate text selected in Chrome's existing PDF viewer directly from the context menu. Results appear in the browser side panel without reopening the PDF, requesting its URL, or covering the original. Selections are isolated by tab and cleared on navigation or close.
- PDF region translation in a dedicated reader: open a local or HTTPS PDF, draw a rectangle, and read its translation beside the selected original. When space is limited, results use a separate panel below the document.
- PDF page navigation, zoom, cancellation, retry, and translation copying. Only selected text is sent to the configured model; the source PDF remains unchanged. Scanned PDFs and OCR are not supported.

### Changed

- PDF selections use requests of at most 4,000 source characters, keeping paragraphs together where possible and splitting oversized paragraphs only between complete sentences. Longer selections continue across multiple requests; a single oversized sentence is rejected without truncation.
- Compact PDF translation panels use smaller text and keep controls above the scrolling translation.

### Fixed

- PDF translations no longer split words or insert artificial paragraph breaks between sentence batches.
- Disconnected PDF side panels stop their tab listeners and heartbeat, retain completed translations, and safely reject further commands without throwing a disconnected-port error.

## [0.1.0-alpha.1] - 2026-10-27

### Added

- A single “DomLingo：AI 翻译” context-menu action that translates selected text when present, otherwise translates the page, and opens Settings when configuration is missing. Keeping one visible item avoids Chrome's automatic submenu grouping; upgrading removes the previous separate selection item.
- In-place translation of a selected sentence or several paragraphs, without sending surrounding text or attributes. Successive selections support stop, latest-selection retry, and reverse-order original-text recovery, including multiple slices of the same text node.
- Illustrated README instructions for model setup and the two translation modes, including real Chrome context-menu screenshots with visible text selection, the actual Settings UI, and local sample-page results with fixed demonstration translations. Browser chrome, accounts, bookmarks, other tabs, and API keys are excluded from saved images.
- A DomLingo app icon in 16, 32, 48, and 128 pixel sizes for the Chrome toolbar, extension management, popup branding, and extension-page favicons.

### Changed

- CI installs the matching Chromium build and system dependencies for the selection-translation browser regression tests.
- Completed semantic blocks now write back immediately instead of waiting for earlier concurrent batches, while split paragraphs, list items, and table rows remain atomic.
- Translation session IDs use secure random bytes on HTTP pages as well as HTTPS, without requiring the secure-context-only `randomUUID` API.

### Fixed

- Switching from a selection translation to a whole-page translation no longer requires a manual restore. Pending selection requests are cancelled, earlier partial changes are restored, and the article is translated from its original text; late selection responses cannot overwrite the new page task.
- Consumed selections are cleared, and an empty context-menu `selectionText` correctly starts page translation on the next blank-space action.

## [0.1.0-alpha.0] - 2026-08-08

### Added

- Product requirements, technical design, and development roadmap.
- GitHub Flow contribution rules and Pull Request/Issue templates.
- Initial WXT, React, TypeScript, testing, and build foundation.
- Initial Provider presets, endpoint validation, runtime permissions, and connection-test UI.
- Device-encrypted local API key persistence with trusted session recovery.
- Granted API origin management and permission revocation in Options.
- Provider, permission, credential encryption, and Ollama-compatible fixture coverage.
- Initial static-page main-content detection, safe source collection, translation, and restore flow.
- Popup controls for on-demand translation, progress polling, stopping, and original-text recovery.
- Closed-Shadow-DOM page progress overlay with stop and restore controls.
- Long-node splitting, time-sliced source collection, partial-failure handling, and cancellation guards.
- Documentation utility-control exclusion and inline-code-aware translation context.
- Segment-count batch limits, transient provider retries, and categorized node failure reporting.
- Ordered DOM commits for concurrent batches, fenced-JSON normalization, and one automatic response-format repair.
- Retry-failed controls in the Popup and page overlay that preserve successful translations.
- Per-endpoint structured-output capability probing with JSON Schema, JSON Mode, and Prompt fallbacks.
- Dynamic output-token budgets, truncation classification, and bounded adaptive splitting for malformed batches.
- A saved 1–3 request concurrency control for provider compatibility testing.
- Conservative 2,000-character/10-segment batches with extra completion-token reserve.
- Atomic semantic-block DOM commits for paragraphs, list items, and table rows, including cached partial results across failed-node retries.
- Automatic request cancellation on tab close, reload, cross-document navigation, pagehide, and SPA route invalidation without adding broad tab permissions.
- Time-sliced main-content scoring and source collection with 5,000-node responsiveness regression coverage.

[Unreleased]: https://github.com/FLF-Gamer/DomLingo-Translation/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/FLF-Gamer/DomLingo-Translation/releases/tag/v1.0.0
[0.1.0-alpha.2]: https://github.com/FLF-Gamer/DomLingo-Translation/releases/tag/v0.1.0-alpha.2
[0.1.0-alpha.1]: https://github.com/FLF-Gamer/DomLingo-Translation/releases/tag/v0.1.0-alpha.1
[0.1.0-alpha.0]: https://github.com/FLF-Gamer/DomLingo-Translation/releases/tag/v0.1.0-alpha.0
