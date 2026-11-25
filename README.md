# 浪人：末代武士 · 原生手柄适配（Frida 原型）

把联想 G7 有线手柄映射为游戏内动作，**直接调用 il2cpp 原生输入函数**，不使用触摸/坐标注入。

## 架构

```
联想 G7 ──evdev──▶ bridge.py (PC) ──Frida RPC──▶ ronin_native_pad.js (游戏内, Jsxposed gadget)
                                                   │ 事件入队
                                                   ▼
                     PlayerInputHandler.Update() 主线程 ──▶ OnAtkDown/Up、OnDefDown/Up、OnFeverInput
```

- ADB 走 **WiFi**（USB-C 口留给手柄）。
- 游戏由 Magisk `jsxposedx-frida`(ZygiskFrida) 注入 frida-gadget，本方案把交互模式设为
  **listen**（`127.0.0.1:27099`，`on_load=resume`），PC 经 `adb forward` 连接，可热重载脚本。
- `bridge.py` 支持**游戏重启自动重连**、**手柄热插拔自动重连**。

## 关键实现

1. **静态 dump 不可用**：Unity 6 / metadata **v39**，Il2CppDumper 6.7.46 不支持。
   → 运行时用 il2cpp 导出 API 按「类名+方法名」解析真实地址（`MethodInfo->methodPointer`）。
2. **主线程安全**：手柄事件只入队，在 `PlayerInputHandler.Update()` / `CharacterManager.OnUpdate()`
   / `AbilitySelectPopupUI.Update()` 的 `onLeave`（Unity 主线程）消费。
3. **防御移动**：`ActionInst_Defense.UpdateMove` 直接 `blr` 调用 `PlayerInputHandler.mDefenseMoveGetter(+0x30)`。
   我方注入 fake delegate：
   - `il2cpp_object_new` 造 `System.Func<Nullable<LVector2>>` 对象，`il2cpp_gchandle_new` 钉住防 GC；
   - `method_ptr(+0x18)` 指向自编 arm64 trampoline，`target(+0x40)` 指向向量缓冲；
   - trampoline 返回 `Nullable<LVector2>`：**hasValue 在 x0 低字节，x 在 x0 高 32 位，y 在 x1**；
   - 摇杆一动即 `OnDefDown`，回死区 `OnDefUp`。
4. **属性卡片**：`AbilitySelectPopupUI.Update` 抓实例；遍历 NGUI 层级收集 3 个激活的
   `Wine.WineButton` 卡片容器；摇杆左右移动光标并**缩放选中卡片**(1.12) 作高亮；A 键调
   `WineButton.ProcessClick()` 确认（走卡片自身点击绑定），失败回退 `OnSelectAbility(index)`。

## 文件

| 文件 | 说明 |
|---|---|
| `g7_keymap.json` | 键位/摇杆配置（热替换，改完重启 bridge.py） |
| `ronin_native_pad.js` | Frida 核心脚本 |
| `bridge.py` | PC 端 getevent → RPC 桥（自动重连/热插拔） |
| `analysis/scripts/` | 运行时枚举/反射/反汇编工具 |
| `tools/diag_*.js` | 弹窗 UI 结构诊断脚本 |
| `tools/live_test.py` | 自动动作序列自测 |

## 运行

```bat
adb connect 192.168.31.52:5555
adb forward tcp:27099 tcp:27099
python bridge.py
```

依赖 `frida==16.7.19`（与设备 gadget 一致）。

## 键位（当前）

| 手柄键 | getevent | 动作 |
|---|---|---|
| A | `BTN_GAMEPAD` | `DEFEND` 长按格挡/轻点弹反；**弹窗中=A 确认选卡** |
| B | `BTN_EAST` | `ATTACK` |
| X | `BTN_NORTH` | `ATTACK` 单发 |
| Y | `BTN_WEST` | `FEVER` 奥义 |
| LB | `BTN_TL` | `SKILL_1` 重击 |
| RB | `BTN_TR` | `DEFEND` 格挡 |
| LT | `BTN_TL2` | `SKILL_1` 重击 |
| RT | `BTN_TR2` | `ATTACK` **连点(长按每 100ms)** |

左摇杆：移动=自动防御+按摇杆方向移动。`stick`: deadzone=0.35、nav_threshold=0.6、invert_y=true、move_scale=1.0。

## 运行时 RVA（libil2cpp.so，基址运行时确定）

```
update 0x1d3eff8  atkDown 0x1d3f238  atkUp 0x1d3f4a0
defDown 0x1d3fca8 defUp 0x1d3fda8    fever 0x1d3fed4
heavy 0x1d3fae0   dash 0x1d3fb38
popupUpdate 0x1e4a6c0  onSelect 0x1e4ab34  wineButton.ProcessClick 0x1bf6770
```

## 已知限制

- WiFi-ADB 下 `adb shell` 单次 RTT ≈ 60ms，`getevent` 长驻流另计；Frida RPC ≈ 7ms。
- `SKILL_*` 依赖游戏时机（连击/招架后）。
- 卡片高亮用缩放（游戏本身无"选中态"），若被布局重置可改 alpha 变暗方案。
