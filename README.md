# KeyVault — OpenRouter API Key 本地管理器（React + Tauri 2）

桌面应用：React + TypeScript + Vite 前端，Rust（Tauri 2）后端负责加密保险库与存储。
首版支持 **OpenRouter**。所有数据只保存在本机应用数据目录，不经过任何第三方服务器；
网络请求只有两种：密钥页「测试连接」由 Rust 后端直连 OpenRouter 的
`GET https://openrouter.ai/api/v1/auth/key` 校验密钥；「Chat 测试」页用 Vercel AI SDK
（`ai` + `@ai-sdk/openai-compatible`）以选中的已存 Key 流式调用模型，以真实对话验证 Key。

> 上一版的纯浏览器实现保留在同级目录 `../api-key-manager-vanilla-backup/`。
> 桌面版保险库与浏览器版 localStorage 是两份独立存储；两者之间用 JSON 导出/导入互通。

## 快速开始

前置：Node ≥ 18、Rust（`rustup`）、macOS 还需 Xcode Command Line Tools。

```bash
cd api-key-manager
npm install
npm run tauri dev        # 开发模式：Vite(1420) + Tauri 窗口，Rust 改动自动重编译
```

构建发行包：

```bash
npm run tauri build      # 生成 .app 与 .dmg
# 产物：src-tauri/target/release/bundle/macos/KeyVault.app
#       src-tauri/target/release/bundle/dmg/KeyVault_0.2.0_<arch>.dmg
# 只编译二进制不打包：npm run tauri build -- --no-bundle
```

也可以用浏览器打开前端做预览/调试（`npm run dev` 后访问 http://localhost:1420）：此时界面的
数据层会自动切换为内置的浏览器适配器（`localStorage` + WebCrypto，语义与 Rust 后端一致），
方便在没有 Rust 环境时看页面。桌面发行版始终走 Tauri 命令。

## 架构

```
┌────────────────────────────── React 前端 (src/) ──────────────────────────────┐
│ App.tsx 状态编排 · 组件：Gate(建库/解锁) / KeyCard / KeyEditorModal /          │
│ ImportModal / ExportModal / SettingsModal / ConfirmModal / StatsBar / Toolbar│
│ lib/api.ts 按运行环境选择适配器：                                               │
│   ├─ lib/tauriAdapter.ts   → invoke('add_key', …) 等 Tauri 命令                │
│   └─ lib/browserAdapter.ts → localStorage 保险库（仅浏览器预览模式）           │
└─────────────────────────────── IPC (JSON) ───────────────────────────────────┘
┌────────────────────────────── Rust 后端 (src-tauri/) ────────────────────────┐
│ lib.rs   命令层：vault_status / create_vault / unlock_vault / lock_vault /    │
│          set_password / list_keys / add_key / update_key / delete_key /      │
│          duplicate_key / set_enabled / import_keys / test_key /              │
│          test_key_value / read_text_file / write_text_file                   │
│ vault.rs 核心：PBKDF2-SHA256(31万轮) 派生密钥 → AES-GCM-256 加密 →           │
│          vault.json 写入 app_data_dir；解锁后密钥与明文仅存于进程内存；        │
│          reqwest 直连 OpenRouter 校验并回填用量/上限/标签                        │
└──────────────────────────────────────────────────────────────────────────────┘
```

文件对话框（导入选文件、导出存文件）用 Tauri dialog 插件选路径，再由 Rust 命令读写文件。

## 功能（与浏览器首版对齐）

- **加密保险库**：主密码 PBKDF2-SHA256（310,000 轮）+ AES-GCM-256；手动锁定 + 可选自动锁定（5/15/30/60 分钟，代码在 App 状态层计时，到时调用后端锁定命令）
- **明文模式**：可跳过密码或随时切换，页面顶部有风险横幅
- **密钥管理**：增删改、复制副本、启用/停用、分组标签、备注；搜索、按标签筛选、多维排序
- **安全展示**：默认掩码，点眼睛临时明文 10 秒自动遮蔽；一键复制完整 Key 或 `.env` 片段
- **连接测试**：逐个/批量直连 OpenRouter，显示有效性、标签、用量、上限与剩余额度进度条
- **Chat 测试**（顶栏「Chat 测试」页）：选择任意已存 Key（掩码显示；停用 Key 亦可测并会提示）、
  模型列表从 OpenRouter 目录实时拉取（离线兜底内置清单）、系统提示词/温度/最大输出可调，
  流式输出 Markdown 回复、显示 Tokens 用量、可随时停止；401/402/404/429 错误会转成中文提示。
  该模块懒加载，密钥页主包不受 AI SDK 影响。已停用锁定时 Chat 组件卸载、对话历史清空
- **导入**：KeyVault 备份 JSON（明文/加密）、普通 JSON 数组、`.env` 文件或粘贴文本，重复自动跳过
- **导出**：加密备份（独立导出密码，WebCrypto 在前端完成）、明文 JSON、复制全部 `.env` 片段
- **外观**：深/浅双主题跟随系统或手动切换；快捷键 `Ctrl/Cmd+K` 搜索、`Esc` 关弹窗

## 数据与安全说明

- 加密模式下磁盘上只有 `vault.json`（盐值 + IV + 密文）。macOS 路径：
  `~/Library/Application Support/app.keyvault.desktop/vault.json`
- 主密码**忘记不可找回**：请提前导出加密备份并单独保管密码。
- 明文模式数据同样位于上述目录（`vault.json` 内含明文 `data` 字段），任何能读该目录的进程都能读取。
- 解锁后的派生密钥与总数据只存在于 Rust 进程内存 Map 中，锁定会清零密钥字节并丢弃数据。
- 对外发送只有两类：密钥页「测试连接」把待测 Key 发往 OpenRouter 官方鉴权接口；
  Chat 测试以所选 Key + 模型向 OpenRouter 发起真实对话请求（流式，产生用量）。除此之外无任何外发。
- 本地存储适合个人设备日常管理复用 Key，不是密码管理器等级方案；团队分发请用 OpenRouter
  的 Provisioning Key 按额度/模型白名单签发子密钥。切勿把真实密钥提交进 Git（`.gitignore` 已忽略
  构建产物，请勿把 `vault.json` 纳入版本库）。

## 已知注意点

- **命令函数不要加 `pub`**：当前环境 rustc 1.98 + tauri-macros 2.8 下，`pub fn` 的命令会因宏
  生成的重导出冲突报 E0255（`__cmd__<name> defined multiple times`），最小示例已复现。
  `src/lib.rs` 中命令均为非 `pub`，请勿"顺手修复"。
- macOS 首次打开未签名构建可能被 Gatekeeper 拦截：右键应用 →「打开」，或执行
  `xattr -dr com.apple.quarantine KeyVault.app`。正式分发需开发者签名 + 公证。
- CSP 在 `tauri.conf.json` 中设为 `null`（便于本地开发）；对外发布时建议收紧为
  `default-src 'self'` 等策略（应用本身不需要前端直连网络，测试走后端）。

## 项目结构

```
api-key-manager/
├── package.json / vite.config.ts / tsconfig*.json
├── index.html
├── src/                      # React 前端
│   ├── main.tsx / App.tsx    # 入口与状态编排（含自动锁定计时、各类弹窗调度）
│   ├── types.ts              # 前后端共享类型与 VaultAdapter 接口
│   ├── lib/
│   │   ├── api.ts            # 按环境选择适配器
│   │   ├── tauriAdapter.ts   # Tauri IPC 适配器（invoke + dialog 插件）
│   │   ├── browserAdapter.ts # 浏览器预览适配器（localStorage + WebCrypto）
│   │   ├── chat.ts           # Vercel AI SDK 流式调用、模型目录、错误中文映射
│   │   ├── importExport.ts   # JSON/.env 解析、加密备份加解密
│   │   └── utils.ts
│   ├── components/           # Gate / KeyCard / ChatBot / 各弹窗 / StatsBar / Toolbar
│   └── styles.css
├── src-tauri/
│   ├── Cargo.toml / build.rs / tauri.conf.json
│   ├── capabilities/default.json   # 窗口权限：core + dialog
│   ├── icons/                      # 应用图标（png/icns/ico）
│   └── src/
│       ├── main.rs / lib.rs        # Builder、命令注册（19 个命令）、文件读写命令
│       └── vault.rs                # 类型、加解密、持久化、OpenRouter 探测、单元测试
└── README.md
```

## 验证状态

- `cargo check` 零警告；`cargo test` 3 个单元测试通过（AES-GCM 往返/错钥失败、OpenRouter 响应映射 200/401）
- `npm run build`（tsc + vite）通过；发布二进制与 `.app`/`.dmg` 均构建成功，`.app` 实测可启动并创建应用数据目录
- React 界面在浏览器适配器模式下用真实 Chrome 做过 16 项流程检查（建库/加密存储/锁定解锁/导入等）全部通过；Tauri 原生窗口内的手点连通性建议首次运行开发者确认一遍
- Chat 页在真实 Chrome 中以虚构 Key 端到端验证：模型目录拉取、流式发送、OpenRouter 401 正确映射为中文横幅、切页签历史保留、无页面异常

## 后续路线（未实现）

- 多厂商 Provider：OpenAI / Anthropic / Gemini 的字段与校验接口、按厂商分组
- 系统钥匙串集成（macOS Keychain / Windows Credential Manager）托管派生密钥，免输主密码选项
- 用量历史与预算提醒；可选的加密备份文件云同步
