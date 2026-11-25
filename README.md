# 浪人：末代武士 · 原生手柄适配（Frida 原型）

把联想 G7 有线手柄映射为游戏内动作，**直接调用 il2cpp 原生输入函数**，不使用触摸/坐标注入。

## 架构

```
联想 G7 ──evdev──▶ bridge.py (PC)  ──Frida RPC──▶  ronin_native_pad.js (游戏内)
                                                     │ 事件入队
                                                     ▼
                        Kengo.PlayerInputHandler.Update() 主线程 ──▶ OnAtkDown/Up、OnDefDown/Up、OnFeverInput
```

- ADB 走 **WiFi**（USB-C 口留给手柄）。
- 游戏由 Magisk 模块 `jsxposedx-frida`（ZygiskFrida）注入 frida-gadget，本方案把其交互模式设为
  **listen**（`127.0.0.1:27099`，`on_load=resume`），PC 经 `adb forward` 连接，支持脚本热重载。

## 关键结论

- 游戏为 Unity 6，`global-metadata.dat` 版本 **39**，Il2CppDumper 6.7.46 静态 dump 失败。
- 改用**运行时 il2cpp API 按「类名+方法名」解析真实地址**（`MethodInfo->methodPointer`），免 RVA 硬编码。
- 玩家输入入口：`Kengo.PlayerInputHandler`
  - `Update(float)`（每帧，主线程取实例 + 消费队列）
  - `OnAtkDown/OnAtkUp/OnAtkInput(bool)`、`OnDefDown/OnDefUp/OnDefInput(bool)`、`OnFeverInput(bool)`
- 技能走 `Kengo.ActionController`：`StartHeavyAttack()` / `StartDashAttack()`（需 `PlayerInputHandler.mAction` 实例）。
- 防御的「点按=弹反 / 长按=格挡」由游戏内部 `ActionInst_Defense` 自行判定，脚本只转发按下/抬起。

## 文件

| 文件 | 说明 |
|---|---|
| `g7_keymap.json` | 键位映射（热替换，改完重启 bridge.py 即生效） |
| `ronin_native_pad.js` | Frida 核心脚本：运行时解析 + 主线程队列 + `rpc.exports.pushEvent` |
| `bridge.py` | PC 端 `adb getevent` 监听 → 查表 → Frida RPC 推送；支持 Ctrl+C 安全退出 |
| `analysis/scripts/` | 运行时枚举/分析脚本（类列表、成员+RVA、探针） |
| `tools/live_test.py` | 自动动作序列自测（等待进入战斗后依次触发） |

## 运行

```bat
adb connect 192.168.31.52:5555
adb forward tcp:27099 tcp:27099
python bridge.py
```

依赖：`pip install frida==16.7.19`（必须与设备 gadget 版本一致）。游戏在战斗中运行。

## 当前键位

| 手柄键 | getevent 事件名 | 动作 |
|---|---|---|
| A | `BTN_GAMEPAD` | `DEFEND` 长按格挡 / 轻点弹反 |
| B | `BTN_EAST` | `ATTACK` |
| X | `BTN_NORTH` | `ATTACK` |
| Y | `BTN_WEST` | `FEVER` 奥义/必杀 |
| LB | `BTN_TL` | `SKILL_1` 重击 |
| RB | `BTN_TR` | `DEFEND` 格挡 |
| LT | `BTN_TL2` | `SKILL_1` 重击 |
| RT | `BTN_TR2` | `ATTACK` 普攻 |

## 运行时 RVA（libil2cpp.so，基址运行时确定）

```
update    0x1d3eff8   atkDown 0x1d3f238   atkUp  0x1d3f4a0
defDown   0x1d3fca8   defUp   0x1d3fda8   fever  0x1d3fed4
heavy     0x1d3fae0   dash    0x1d3fb38   cmUpdate 0x1d25458
```

## 已知限制

- WiFi-ADB：`adb shell` 单次 RTT ≈ 60ms，`getevent` 长驻流另计；Frida RPC ≈ 7ms。
- `SKILL_*`（重击/冲刺）依赖游戏时机（连击后、招架后等），非随时可用。
- 改键位后需重启 `bridge.py`（无需重启游戏）。
- WiFi 断线会导致 ADB 掉线，需重连。
