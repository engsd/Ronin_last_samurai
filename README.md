# 浪人：末代武士 · 本地研究工程

> 目标游戏：`com.dreamotion.ronin`（2.20.780，Unity 6 / il2cpp，arm64-v8a）
> 真机：联想 Y700（TB321FU，Android 14 / ZUI 16.1，Magisk Alpha + Zygisk）
> 本仓库按 **单机 / 离线技术验证** 处理，只研究客户端本地行为。

---

## 目录一览

| 目录 | 内容 | 入口文档 |
|---|---|---|
| **`01_手柄模块/`** | 把有线手柄（联想 G7）映射成游戏内动作，直接调 il2cpp 原生函数 | [`01_手柄模块/README.md`](01_手柄模块/README.md) |
| ├─ `A_Frida原型/` | 第一版实现：PC `bridge.py` + 游戏内 JS（ZygiskFrida gadget） | [`A_Frida原型/README.md`](01_手柄模块/A_Frida原型/README.md) |
| └─ `B_Zygisk最终版/` | 最终实现：纯原生 C++ Zygisk 模块（**已跑通**，v2.2） | [`B_Zygisk最终版/README.md`](01_手柄模块/B_Zygisk最终版/README.md) |
| **`02_金币玉石体力轮回/`** | 货币/体力/轮回等本地内存结构与读写验证 | [`02_金币玉石体力轮回/README.md`](02_金币玉石体力轮回/README.md) |
| **`_共享资产/`** | 两边都用的工具链与静态分析产物（il2cpp dump、Il2CppDumper、dnSpy、frida 二进制） | [`_共享资产/README.md`](_共享资产/README.md) |
| `logs/` | 运行时日志（各脚本按"仓库根/logs"约定写入，**勿移动**） | — |
| `.venv/` | PC 端 Python 虚拟环境（frida 客户端），**勿移动**（venv 路径写死） | — |

## 五分钟上手

**只想用手柄玩** → 看 [`B_Zygisk最终版/README.md`](01_手柄模块/B_Zygisk最终版/README.md)：刷 `build/ronin-zygisk-v13.zip` → 重启 → 先插手柄再开游戏。

**想改手柄键位** → `01_手柄模块/A_Frida原型/g7_keymap.json`（Frida 版）/ 设备内 `Android/data/com.dreamotion.ronin/files/g7_keymap.json`（Zygisk 版，支持热重载）。

**想了解踩过的坑 / 下一版怎么开发** → [`01_手柄模块/B_Zygisk最终版/手柄模块开发必走文档.md`](01_手柄模块/B_Zygisk最终版/手柄模块开发必走文档.md)（必读）。

**想改货币** → [`02_金币玉石体力轮回/交接手册.md`](02_金币玉石体力轮回/交接手册.md)。

## 两条实现路线的关系

```
A_Frida原型   PC 抓 evdev → Frida RPC → JS 在 Unity 主线程调 il2cpp     ← 先验证"能不能做到"
B_Zygisk版    root companion 读 evdev → pipe → C++ 钩子调 il2cpp        ← 最终形态，无需 PC
```
A 是探路（快速试错、拿到类名/RVA/字段偏移），B 是成品（脱离 PC、无 Frida、开机即用）。**两者的 il2cpp 结论可以互相对照**：A 里验证过的类/方法/RVA 就是 B 的常量表来源。

## 环境约定

```bash
# 设备
adb connect 192.168.31.52:5555        # Wi-Fi ADB（已设 persist.adb.tcp.port=5555，重启不掉）
# PC 端 frida 客户端
.\.venv\Scripts\python.exe -c "import frida;print(frida.__version__)"
```
