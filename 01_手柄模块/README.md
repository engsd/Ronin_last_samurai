# 01 · 手柄模块

把联想 G7 有线手柄（`/dev/input/eventX`）映射成《浪人：末代武士》里的战斗动作与 UI 操作。
**不用触摸/坐标注入**，全部通过调用 il2cpp 里的真实方法完成。

## 两套实现，怎么选

| | `A_Frida原型/` | `B_Zygisk最终版/` |
|---|---|---|
| 形态 | PC 端 `bridge.py` + 游戏内 JS | 纯原生 C++ Zygisk 模块（`.so`） |
| 需要 PC 吗 | **需要**（PC 读 evdev + Frida RPC） | **不需要**，开机即用 |
| 注入依赖 | Magisk `jsxposedx-frida`（ZygiskFrida gadget，listen `127.0.0.1:27099`） | Magisk + Zygisk（模块自带 companion） |
| 热插拔 | bridge 自动重连 | companion 保活 pipe，自动重开设备 |
| 状态 | ✅ 可跑（探路用） | ✅ **已跑通 v2.2，推荐** |
| 适合用来 | 快速试类名/方法/RVA/字段偏移、改逻辑后立刻见效 | 日常使用 / 交付 |

> **结论**：日常用手柄 → 直接用 `B_Zygisk最终版`。
> 要改功能/换游戏、需要边改边看 → 用 `A_Frida原型` 探路，结论再落到 B 的常量表里。

## 两个子目录

### `A_Frida原型/`
| 文件 | 说明 |
|---|---|
| `bridge.py` | PC 端主程序：读 evdev → 解析键位 → Frida RPC 推给游戏；自动重连 |
| `ronin_native_pad.js` | 游戏内脚本：主线程队列消费、fake delegate、UI 焦点层 |
| `g7_keymap.json` | 键位映射（TAP/HOLD/REPEAT、死区、导航阈值） |
| `项目计划书.txt` / `AGENT_TASK_SPECIFICATION.txt` | 立项与任务书（历史文档） |
| `tools/` | `diag_*.js`（UI 层级诊断）、`ocr.ps1`（截图 OCR）、`live_test.py`、`net_probe.js` |

### `B_Zygisk最终版/`
| 路径 | 说明 |
|---|---|
| **`手柄模块开发必走文档.md`** | ⭐ **必读**：正确路线 + 六道坎 + 常量表 + 排查方法论 |
| `踩坑记录-原生Zygisk-2026-11-26.md` | 12 个版本的演进与"错误结论如何形成"（含勘误） |
| `项目总结.md` | Frida 版验证到的类/方法/RVA/字段偏移（B 的常量表来源） |
| `审计提示词.md` | 上线前审计清单（历史文档，路径按当时布局写的） |
| `native/` | C++ 源码（`jni/ronin_pad.cpp`、`keymap.*`、`zygisk.hpp`、shadowhook 2.0.0） |
| `module/` | Magisk 模块壳（`module.prop`、`customize.sh`、`zygisk/arm64-v8a.so`） |
| `build/` | 全部历史产物 `ronin-zygisk-v1..v13.zip`（v13 = 可用版），`orig-v1.zip` = 最初原件 |
| `tools/` | 真机排查脚本（`probe_*.sh`、`wait_pad.sh`、`chk.sh`） |

## 一句话数据流（B 版）

```
G7 ──evdev──▶ companion(root) ──pipe──▶ App: epoll → 事件队列
                                            │
                    UnityMain 每帧钩子（PlayerInputHandler.Update / LUILayerManager.Update）
                                            ▼
                             战斗动作 / 摇杆防御移动 / UI 焦点与点击
```

## 关键约束（血泪版，详见必走文档）

1. 目标库**绝不 `dlopen`**（会在模块自己的 namespace 里造出第二份未初始化副本）。
2. 输入通道**只走 pipe**（evdev fd 过不了 SELinux）。
3. il2cpp 调用**只在 UnityMain**，函数指针用 `base + 静态偏移`。
4. 改完模块**必须重启**（Magisk 开机缓存模块 `.so`）。
