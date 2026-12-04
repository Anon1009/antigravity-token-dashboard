# Antigravity Token Dashboard

A 100% local, zero-dependency **Sidecar UI plugin** for **Google Antigravity 2.0** (Windows / macOS / Linux) that renders a real-time AI telemetry & API cost dashboard in the right-side auxiliary pane.

一款专为 **Antigravity 2.0**（支持 Windows / macOS / Linux 全平台）打造的完全本地化、零外部依赖 **官方 Sidecar 右侧辅助面板插件**，用于实时监控对话中的模型输出速度、按模型分类用量与等效 API 费用消耗。

## Features / 核心功能

- **Equivalent API Cost (`USD`) & Cache Savings / 等效 API 费用与缓存节省**：Estimates standard API spend in USD (net input, discounted cache reads, and reasoning/output tokens) alongside prompt-cache cost savings.
- **Base Model Grouping & All-Models Summary / 基础模型分类（不区分思考档位）与总计**：Collapses noisy thinking-tier duplicates (`Low` / `Medium` / `High` / `XHigh`) into clean base model families (`Gemini 4 Neon`, `Gemini 4 Carbon`, `Gemini 4 Hydrogen`, `Orchestrator`, `Claude Opus 5.5`, `Claude Sonnet 5.5`, etc.) plus an **All Models (`Σ`)** summary and multi-session aggregation.
- **Live Output Speed (`tok/s`) / 实时输出速度**：Combines official lifecycle hooks (`PreInvocation`, `Stop`) and live `transcript.jsonl` watching to compute per-call, session-average, and peak `tok/s`.
- **Prompt Cache Hit Rate & Context Window (`%`) / 缓存命中率与上下文占比**：Tracks cache hit rates and exact context window utilization per conversation, with readable conversation title previews.
- **Interactive Charts & Breakdown Tables / 趋势图表与明细**：Switchable SVG trend charts (`tok/s`, `Cost $`, `Context %`, `Cache %`), clickable per-model summary rows, and a per-step call breakdown table synced to Antigravity's light/dark theme.

## Installation / 安装方式

Requires **Antigravity 2.0** and **Node.js** (`node` in `PATH` — works out of the box on macOS, Windows, and Linux; no Python required).

```bash
# macOS / Linux
git clone https://github.com/Anon1009/antigravity-token-dashboard.git ~/.gemini/config/plugins/token-dashboard

# Windows (PowerShell)
git clone https://github.com/Anon1009/antigravity-token-dashboard.git "$env:USERPROFILE\.gemini\config\plugins\token-dashboard"
```

After cloning:
1. Restart Antigravity (or toggle **Token Dashboard** off and on under **Customizations → Installed**).
2. Open **Token Dashboard** from the right-side auxiliary pane.

## How It Works / 实现原理

- **Cross-Platform Hooks (`hooks.json` + `hooks/record_timing.mjs`)**: Records millisecond timestamps on `SessionStart`, `PreInvocation`, `PostInvocation`, and `Stop` into `.data/timings/<conversationId>.jsonl` using Node.js (compatible with both Unix `sh -c` and Windows `cmd /c`).
- **Sidecar (`sidecars/token_dashboard/`)**: Uses Antigravity's built-in `sidecar_sdk` (`SidecarApp`) to watch `transcript.jsonl` in real time, resolve model families & context limits via `GetAvailableModels` and step metadata, compute equivalent API USD costs, and serve the dashboard UI.
- **Privacy**: Everything runs locally on `127.0.0.1`. No data is sent to any external server.

## License

[MIT](./LICENSE)
