# _共享资产（两个项目共用的工具链 / 静态分析产物）

> 这里的东西**不参与运行**，只是"要用的时候有"。缺了可以重新生成；所以大部分不入库（见根目录 `.gitignore`）。

## 目录

| 路径 | 内容 | 入库 |
|---|---|---|
| `analysis/input/` | 从设备提取的 `libil2cpp.so`（72MB）+ `global-metadata.dat` —— **所有偏移/RVA 的来源** | ❌ 太大 |
| `analysis/dump/` | Il2CppDumper 的输出与中间产物（metadata 变体等） | ❌ 太大 |
| `analysis/scripts/` | 跑在游戏里的 il2cpp 枚举脚本（`enum_classes.js` / `enum_members.js` / `inspect.js` / `probe_il2cpp.js`） | ✅ |
| `il2cpp脚本/` | 通用 il2cpp 探测小工具（`dump.js` / `enum.js` / `hook.js` / `probe.js`） | ✅ |
| `Il2CppDumper-win-v6.7.46/` | 静态 dumper（对 Unity 6 / metadata v39 不可靠，实际走运行时解析） | ❌ |
| `dnSpy-net-win64/` | 反编译工具（只能看 Mono dll，本项目基本用不上） | ❌ |
| `frida/` | `frida-server*`、`libgadget*.so`、`config.json.new`、`JsxposedXSo-config.json.bak`（设备侧 gadget 配置） | ❌ 二进制 |

## 常用命令（这些路径在文档里被引用）

```bash
# 导出某个 il2cpp 函数的静态偏移（B 版常量表的生成方式）
NDK=C:/Users/eng/AppData/Local/Android/Sdk/ndk/30.0.16248370
$NDK/toolchains/llvm/prebuilt/windows-x86_64/bin/llvm-readelf.exe \
    --dyn-syms -W  "_共享资产/analysis/input/libil2cpp.so" | grep il2cpp_

# 反汇编某个 RVA（确认是不是函数入口）
$NDK/toolchains/llvm/prebuilt/windows-x86_64/bin/llvm-objdump.exe \
    -d --start-address=0x1d3eff8 --stop-address=0x1d3f020 \
    "_共享资产/analysis/input/libil2cpp.so"

# 设备上取新版本库（游戏更新后重做常量表）
adb pull /data/app/*/com.dreamotion.ronin-*/lib/arm64/libil2cpp.so "_共享资产/analysis/input/libil2cpp.so"
```

> **前提**：`analysis/input/libil2cpp.so` 必须与设备上正在跑的那份**是同一个文件**。
> 校验方法：`sha256sum` 对比设备上的同名文件；或用文档里的 backtrace 偏移做交叉验证（偏移能对上就说明同版本）。
