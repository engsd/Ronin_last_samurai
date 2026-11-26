# A · Frida 原型（探路版）

> 作用：**快速验证 il2cpp 侧能做到什么**。改完 JS 立刻生效，不用编译、不用刷模块、不用重启。
> 需要 PC 一直连着（PC 读 `/dev/input`，通过 Frida RPC 把事件推给游戏）。

## 运行

```bat
:: 1) 端口转发（gadget 在游戏进程内 listen 127.0.0.1:27099）
adb -s 192.168.31.52:5555 forward tcp:27099 tcp:27099

:: 2) 启动（在仓库根目录执行）
cd /d D:\code\ronin
.\.venv\Scripts\python.exe "01_手柄模块\A_Frida原型\bridge.py"
```

前置条件：
- 游戏**已在前台运行**（gadget 随进程注入；Attach 模式，不用 Spawn）。
- 手柄已插好（bridge 会自动找 `GAMESIR` 设备节点，热插拔自动重连）。
- Magisk 的 `jsxposedx-frida` 模块启用，且其配置里 ronin target = `enabled: true`。
  **注意**：跑 B（Zygisk 版）时建议把它关掉，避免双注入。

`bridge.py` 会自动：找设备 → 读键位 → 附加进程 → 加载 `ronin_native_pad.js` → 游戏重启/手柄重插后重连。

## 文件

| 文件 | 说明 |
|---|---|
| `bridge.py` | PC 主程序。路径全部相对自身目录，可任意 CWD 启动 |
| `ronin_native_pad.js` | 游戏内脚本（il2cpp 解析、主线程队列、fake delegate、UI 焦点层） |
| `g7_keymap.json` | 键位映射；改完重启 bridge 生效 |
| `项目计划书.txt` | 立项方案（约束、职责分工、验收） |
| `AGENT_TASK_SPECIFICATION.txt` | 给 AI/协作者的执行清单（历史） |
| `tools/diag_*.js` | 现场诊断：按钮/卡片/组件/礼物/主界面/大厅/文字/弹窗/截图 |
| `tools/ocr.ps1` | Windows OCR（读截图文字，辅助确认 UI 文案） |
| `tools/live_test.py` | 单次联调小脚本（读 `ronin_native_pad.js` 注入并跑一轮） |
| `tools/net_probe.js` | 通用 il2cpp 探测（类/字段/方法枚举） |

日志：`<仓库根>/logs/`（`bridge.log`、`getevent_*.log`、`inspect_ui.txt`、`live_test.log` …）。

## 这套原型的价值（别删）

B（Zygisk 版）里所有**类名 / 方法名 / RVA / 字段偏移 / delegate 布局**都是在这套里验证出来的：

- `Kengo.PlayerInputHandler.Update(float)` → RVA `0x1d3eff8`
- `LmgLib.LUILayerManager.Update()` → RVA `0x1eadf20`
- `mDefenseMoveGetter` / `mAction` / `mTabs` / `WineButton.mIsEnabled(+0x90)`
- fake delegate：`method_ptr +0x18 / method +0x28 / target +0x40`，trampoline 返回 `Nullable<LVector2>`
- `Nullable<LVector2>` 返回约定：`x0` 低字节 hasValue、`x0` 高 32 位 x、`x1` 低 32 位 y

换游戏版本或换游戏时：**先用这套跑通，再把结论抄到 B 的常量表**（见 `../B_Zygisk最终版/手柄模块开发必走文档.md` 第 3 节）。
