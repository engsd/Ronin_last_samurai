# B · Zygisk 最终版（纯原生，已跑通）

> `version=v2.2` / `versionCode=13` / `ronin-zygisk-v13.zip`
> sha256 `e1664b321af543438928e7ec667b54a403da34b1f8dcac55c926d334c6740da9`
> 实测：连续运行 42 分钟，`FAILED|abort|missing` 日志 0 条；热插拔自动重连正常。

## 文档索引（都在本目录根）

| 文档 | 什么时候看 |
|---|---|
| ⭐ **`手柄模块开发必走文档.md`** | **动手前必读**。正确路线、六道坎、常量表（2 hook RVA + 20 个 il2cpp 偏移）、排查方法论、上线 checklist |
| `踩坑记录-原生Zygisk-2026-11-26.md` | 想知道"为什么不能那么做"。12 个版本演进 + 两条被推翻的错误结论 |
| `项目总结.md` | Frida 阶段验证到的类/方法/RVA/字段偏移（本模块常量表的来源） |
| `审计提示词.md` | 上线前的静态审计清单（历史文档，其中目录树是旧布局） |

## 快速上手（刷机）

```bash
# 1) 装（或 Magisk App 里"从本地安装"选 build/ronin-zygisk-v13.zip）
adb -s 192.168.31.52:5555 push build/ronin-zygisk-v13.zip /data/local/tmp/v13.zip
adb -s 192.168.31.52:5555 shell su -c 'magisk --install-module /data/local/tmp/v13.zip'

# 2) 必须重启（Magisk 开机缓存模块 .so）
adb -s 192.168.31.52:5555 reboot

# 3) 先插手柄，再开游戏（顺序不能反）
```

> **手柄必须在启动游戏前插好**：companion 只在 `preAppSpecialize` 能拿通道，特化后 SELinux 禁止再用那个 socket。
> 游戏已经开着的时候插手柄，要**重启游戏**才会生效。

## 验证（成功的样子）

```bash
adb logcat -d | grep RoninPad
```
```
I RoninPad: preAppSpecialize pkg=com.dreamotion.ronin
I RoninPad: companion pick /dev/input/event10 (GAMESIR Legion Gaming Controller G7)
I RoninPad: companion: streaming events into pipe
I RoninPad: got pad fd=67
I RoninPad: libil2cpp copies=1  #1.base=0x…            ← 必须 copies=1
I RoninPad: shadowhook_init err=0
I RoninPad: hook PlayerInputHandler.Update @0x… OK (copy#1)
I RoninPad: hook LUILayerManager.Update @0x… OK (copy#1)
I RoninPad: hooks installed=2  resolve deferred to Unity main thread
I RoninPad: init done
I RoninPad: bind_syms by rva ok, base=0x…
I RoninPad: resolved pih_update=0x… lm_update=0x… top=0x… startbattle=0x… click=0x…
I RoninPad: delegate built tramp=0x… buf=0x… obj=0x… handle=…
I RoninPad: main-thread resolve OK (1 ms)              ← 决定性的一行
```

失败也有明确分界：`main-thread resolve FAILED, stay passive` → 模块静默、游戏不受影响。

## 目录

| 路径 | 内容 |
|---|---|
| `native/` | 源码：`jni/ronin_pad.cpp`（主模块）、`jni/keymap.cpp/.hpp`、`jni/zygisk.hpp`、`third_party/shadowhook`（2.0.0，**已打降级补丁**）、`build_module.sh`、`CMakeLists.txt` |
| `module/` | Magisk 模块壳：`module.prop`、`customize.sh`、`zygisk/arm64-v8a.so`、`META-INF/…` |
| `build/` | 全部历史产物 `v1..v13`；`orig-v1.zip` = 最初原件（回滚用） |
| `tools/` | 真机排查脚本：`probe_maps.sh`（数 libil2cpp 副本）、`probe_threads.sh`（线程 wchan）、`probe_state.sh`、`probe_guard.sh`、`probe_fifo.sh`、`wait_pad.sh`、`chk.sh`（magisk db） |

## 重新编译

```bash
# 在任何目录都能跑（脚本自己 cd 到本目录）
bash "01_手柄模块/B_Zygisk最终版/native/build_module.sh"
```
产物：`native/build/libroninpad.so` → strip 后 `module/zygisk/arm64-v8a.so` → 打包 `build/ronin-zygisk-v1.zip`
（⚠️ 脚本固定输出名为 `v1.zip`，**别拿文件名当版本号**，按 sha256 归档，见必走文档 E9）

> 注：重建出的 `.so` 与 `build/ronin-zygisk-v13.zip` 里的那份**字节不同但功能等价**（编译时间戳/路径差异）。
> 要交付/刷机请用 `build/ronin-zygisk-v13.zip`（已验证过的那份）。

依赖：NDK `30.0.16248370`、CMake `4.1.2`（路径在脚本顶部可改 `NDK`/`CM` 环境变量）。

## 回滚

```bash
adb push build/orig-v1.zip /data/local/tmp/orig.zip        # 最初原件，不生效但零风险
adb shell su -c 'magisk --install-module /data/local/tmp/orig.zip'
adb reboot
```
或直接 Magisk 里删除模块（`/data/adb/modules/ronin_native_pad`）后重启。**不存在砖机路径**（模块无开机脚本、不写分区）。
