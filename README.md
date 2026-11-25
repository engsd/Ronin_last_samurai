# 浪人：末代武士 · 原生手柄适配（Frida 原型）

把联想 G7 有线手柄映射为游戏内动作，**直接调用 il2cpp 原生函数**，不使用触摸/坐标注入。

## 架构

```
联想 G7 ──evdev──▶ bridge.py (PC) ──Frida RPC──▶ ronin_native_pad.js (游戏内, Jsxposed gadget)
                                                   │ 事件入队
                                                   ▼
                     PlayerInputHandler.Update() / LUILayerManager.Update() 主线程
                     ──▶ 战斗输入 / UI 焦点与点击
```

- ADB 走 **WiFi**；游戏由 Magisk `jsxposedx-frida`(ZygiskFrida) 注入 frida-gadget（listen `127.0.0.1:27099`）。
- `bridge.py`：游戏重启/手柄热插拔**自动重连**。

## 关键实现

1. **静态 dump 不可用**（Unity 6 / metadata v39）→ 运行时按「类名+方法名」解析地址。
2. **主线程安全**：事件入队，在 `PlayerInputHandler.Update` / `CharacterManager.OnUpdate` /
   `LUILayerManager.Update` 的 `onLeave`（主线程）消费。
3. **防御移动**：注入 fake delegate 到 `PlayerInputHandler.mDefenseMoveGetter`（`il2cpp_object_new` +
   `il2cpp_gchandle_new` 钉住防 GC；arm64 trampoline 返回 `Nullable<LVector2>`：hasValue 在 x0 低字节、x 在 x0 高 32 位、y 在 x1）。
4. **属性卡片**（`AbilitySelectPopupUI`）：遍历层级取 3 个激活 `Wine.WineButton` 容器，摇杆选、缩放高亮、
   A 调 `WineButton.ProcessClick()`。
5. **通用 UI 焦点层**：`LmgLib.LUILayerManager.Update` 全局 tick + `get_TopLayer()` 取当前界面；
   `HomeUI` 从 `LobbyUI.mTabs` 定位；主界面 X → `HomeUI.StartBattle()`。
   - A 按**按钮文字**匹配 `确认/确定/关闭/回归/返回/继续/OK` → `WineButton.ProcessClick()`
   - 摇杆左右切换焦点 + 缩放高亮（1.12）
   - **每次动作现场重扫当前界面再调用**（不跨帧缓存对象），避免点到已销毁对象触发 Unity 异常崩溃

## 文件

| 文件 | 说明 |
|---|---|
| `g7_keymap.json` | 键位/摇杆配置（热替换，改完重启 bridge.py） |
| `ronin_native_pad.js` | Frida 核心脚本 |
| `bridge.py` | PC 端 getevent → RPC 桥（自动重连/热插拔） |
| `analysis/scripts/` | 运行时枚举/反射/反汇编工具 |
| `tools/diag_*.js` | 各界面结构诊断脚本 |
| `tools/live_test.py` | 自动动作序列自测 |

## 运行

```bat
adb connect 192.168.31.52:5555
adb forward tcp:27099 tcp:27099
python bridge.py
```

依赖 `frida==16.7.19`（与设备 gadget 一致）。

## 键位（战斗）

| 手柄键 | getevent | 动作 |
|---|---|---|
| A | `BTN_GAMEPAD` | 防御/一闪；**UI 中=确认/关闭/回归** |
| B | `BTN_EAST` | 攻击 |
| X | `BTN_NORTH` | 攻击（单发）；**主界面=开始战斗** |
| Y | `BTN_WEST` | 奥义 |
| LB / LT | `BTN_TL/TL2` | 重击 |
| RB | `BTN_TR` | 格挡 |
| RT | `BTN_TR2` | 普攻**连点(100ms)** |

左摇杆：战斗=自动防御+移动；UI=切换焦点。`stick`: deadzone0.35 / nav0.6 / invert_y / move_scale。

## 运行时 RVA（libil2cpp.so，基址运行时确定）

```
update 0x1d3eff8  atkDown 0x1d3f238  atkUp 0x1d3f4a0
defDown 0x1d3fca8 defUp 0x1d3fda8    fever 0x1d3fed4
heavy 0x1d3fae0   dash 0x1d3fb38
AbilitySelectPopupUI.Update 0x1e4a6c0  OnSelectAbility 0x1e4ab34
FreeAbilityPopupUI.AbilityConfirm 0x1e4d97c
WineButton.ProcessClick 0x1bf6770
HomeUI.StartBattle 0x1f615ac   LUILayerManager.Update 0x1eadf20  get_TopLayer 0x1ead69c
```

## 已知限制

- WiFi-ADB 下 `adb shell` RTT ≈ 60ms，Frida RPC ≈ 7ms。
- `SKILL_*` 依赖游戏时机。
- 卡片/UI 高亮用缩放（游戏本身无"选中态"）。
- 调用游戏托管方法在极端时机仍可能抛异常；已尽量采用"现场扫描+立即调用"降低风险。
