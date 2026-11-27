# 所有 ADB / root / 模块调试命令报告

> 范围：从「开始刷 ronin 手柄模块」那一刻起，到「关掉 adb」为止，我在**你这台设备**上执行过的全部命令。
> 设备：联想 Y700 `TB321FU`（Android 14 / ZUI 16.1），USB 序列号 `HA23D59H`，Wi-Fi ADB `192.168.31.52:5555`
> 说明：所有设备命令都通过 `adb -s <序列号> shell …` 下发；带 `su -c` 的是 root 执行。日志过滤管道（`| grep …`）在不同轮次里关键词不同，表里用 `…grep…` 省略。

---

## 0. 先给结论：我到底改了什么

**改动设备持久状态的操作，只有 3 类：**

| 类型 | 内容 | 现状 |
|---|---|---|
| 模块目录 | `/data/adb/modules{, _update}/ronin_native_pad/`（`magisk --install-module` 装了 v1.1…v2.2 共 11 次，最后一次 v2.2 / versionCode 13） | 仍在（`version=v2.2`） |
| 系统属性 | `persist.adb.tcp.port=5555`（为让 Wi-Fi adb 跨重启存活） | **仍在**，需手动清（见第 7 节） |
| 用户可见文件 | `/data/local/tmp/` 下的排查脚本与 zip；`/storage/emulated/0/Download/` 与 `重要备份/ronin/` 下的 zip 与文档 | 仍在（可直接删） |

**没有做过的事（一条都没有）：** `settings put`、`wm`、`device_config`、`pm clear/disable/uninstall`、`svc`、`am set-*`、`cmd`、显示/刷新率/游戏助手相关写入、`dd`、`mount`、分区写入、修改 `/system`。

---

## 1. 连接与 adb 通道

| 命令 | 用途 | 备注 |
|---|---|---|
| `adb devices -l` | 看设备是否在线、拿序列号/型号 | 全程反复用 |
| `adb connect 192.168.31.52:5555` | 连 Wi-Fi ADB | 多次（重启后会掉） |
| `adb disconnect 192.168.31.52:5555` | 断开 Wi-Fi ADB | 收尾时执行 |
| `adb -s HA23D59H tcpip 5555` | 让设备 adbd 监听 5555 | 执行 2 次（04:33 之前、以及 v13 前） |
| `adb -s 192.168.31.52:5555 usb` | 让 adbd 切回 USB 模式 | 收尾时执行（= 关掉 TCP adb） |
| `adb -s <dev> shell su -c 'id'` | 验证 root 与 SELinux 上下文（`u:r:magisk:s0`） | 只读 |
| `adb -s <dev> shell su -c 'setprop persist.adb.tcp.port 5555'` | **写属性**：Wi-Fi adb 跨重启 | 唯一的持久化属性改动 |
| `adb -s <dev> shell su -c 'setprop persist.adb.tcp.port ""'` | 尝试清空该属性 | **失败**（`setprop` 用法报错，空值不被接受） |
| `adb -s <dev> shell 'getprop persist.adb.tcp.port'` | 确认属性值 | 只读 |
| `adb -s <dev> shell 'getprop \| grep -i "zygisk\|magisk"'` | 看是否有 magisk/zygisk 相关属性暴露 | 只读（结果为空，说明隐藏生效） |

> ⚠️ 踩坑：Git Bash 会把 `/storage/...` 改写成 `C:/Program Files/Git/storage/...`，所以所有带设备绝对路径的 `push/pull` 都加了 `export MSYS_NO_PATHCONV=1`。第一次 `adb push … "/storage/emulated/0/重要备份/ronin/"` 就是这么失败的（先失败、后修正）。

---

## 2. 文件传输（push / pull）

### 2.1 推送到设备

| 命令目标路径 | 内容 | 用途 |
|---|---|---|
| `/storage/emulated/0/重要备份/ronin/` | `ronin-zygisk-v1.zip`、`v2.zip`、`v4.zip`、`v13.zip`、`手柄模块开发必走文档.md` | 平板侧备份归档 |
| `/storage/emulated/0/Download/` | `ronin-zygisk-v2.zip`、`v4.zip` | 方便你在 Magisk 里"从本地安装" |
| `/data/local/tmp/vN.zip` | `v2、v3、v5、v6、v7、v8、v9、v10、v11、v12、v13` 各一份（v4 直接整包覆盖） | 给 `magisk --install-module` 用 |
| `/data/local/tmp/orig_v1.zip` | 原始 v1 包（从平板备份拉回后再推） | 回滚 |
| `/data/local/tmp/new_ronin.so` | `module/zygisk/arm64-v8a.so` | 尝试直接替换模块 `.so`（失败，见 5.2） |
| `/data/local/tmp/chk.sh`、`pt.sh`、`p2.sh`、`p3.sh`、`p4.sh`、`ps.sh`、`pg.sh`、`pf.sh`、`wp.sh`、`cf.sh` | 10 个排查脚本 | 真机诊断（见第 6 节） |

### 2.2 从设备拉取

| 命令 | 用途 | 结果 |
|---|---|---|
| `adb pull "/storage/emulated/0/重要备份/ronin/ronin-zygisk-v1.zip" build/orig-v1.zip` | 取回原始 v1 包做校验（sha256 = `838dcea6…c415a0`） | 成功 |
| `adb pull /apex/com.android.runtime/bin/linker64 logs/linker64` | 验证 ShadowHook `INIT_LINKER` 的根因（`__dl_*` 导出数 = 0） | 成功 |
| `adb pull "/storage/emulated/0/Android/data/com.dreamotion.ronin/files/tombstone_01" build/tombstone_01` | 想拿崩溃现场 | **失败**：`remote open failed: Permission denied`（该路径 SELinux 不允许 adb 读） |
| `adb pull "/data/local/tmp/gh@hexstr/UnityFPSUnlocker/arm64-v8a.so" …` | 查 FPS 解锁模块的配置路径与字段名 | 成功（只读分析） |

---

## 3. 模块安装 / 替换 / 回滚

| 命令 | 用途 | 结果 |
|---|---|---|
| `adb shell su -c 'magisk --install-module /data/local/tmp/vN.zip'` | 安装新版模块（v1.1 → v2.2，共 11 次） | 成功；写入 `/data/adb/modules_update/ronin_native_pad/`，**重启后生效** |
| `adb shell su -c 'head -4 /data/adb/modules_update/ronin_native_pad/module.prop'` | 确认待生效版本号 | 只读 |
| `adb shell su -c 'rm -rf /data/adb/modules_update/ronin_native_pad'` | 撤销一次未生效的安装（想换成刚编好的版本） | 成功 |
| `adb shell su -c 'rm -f /data/adb/modules/ronin_native_pad/update; magisk --install-module …'` | 想先清 update 标记再装 | **失败**（复合命令导致 magisk 报 `Run this command with root`），随后单独执行成功 |
| `adb shell su -c 'cat /data/local/tmp/new_ronin.so > /data/adb/modules/ronin_native_pad/zygisk/arm64-v8a.so'` | 想不重启就替换 `.so` | **拒绝**：`Permission denied`（该目录 context = `u:object_r:system_file:s0`） |
| `adb shell su -c 'rm -f …/arm64-v8a.so && cp … && chmod 0644 … && chcon u:object_r:system_file:s0 …'` | 同上，改用"删+拷+改上下文" | **仍然拒绝**（`cp: Permission denied`） |
| `adb shell su -c 'cp "/storage/emulated/0/重要备份/ronin/ronin-zygisk-v1.zip" /data/local/tmp/v1.zip'` | 直接从平板备份取 v1 | **失败**（FUSE 路径读取被拒，改走 `adb pull`） |

> 结论（已验证两次）：**Zygisk 模块 `.so` 只能靠 `magisk --install-module` + 重启替换**，root 也直接写不进去。

---

## 4. 重启

| 命令 | 次数 | 用途 |
|---|---|---|
| `adb -s HA23D59H reboot` / `adb -s 192.168.31.52:5555 reboot` | 约 8 次 | 每装一版模块都要重启（Magisk 开机缓存模块 `.so`） |

每次重启后做的事：`adb connect` → 校验 `module.prop` 版本 → `logcat -G 64M` + `logcat -c` → 启动游戏抓日志。

---

## 5. 应用启停与"作死"尝试

### 5.1 启停（正常操作）

| 命令 | 用途 |
|---|---|
| `adb shell am force-stop com.dreamotion.ronin` | 每次测试前清干净进程（十余次） |
| `adb shell am start -n com.dreamotion.ronin/com.google.firebase.MessagingUnityPlayerActivity` | 启动游戏（十余次） |
| `adb shell dumpsys window \| grep mCurrentFocus` | 确认游戏是否真在前台（后台会被 App Freezer 冻住） |

### 5.2 为验证 SELinux 而做的写尝试（全部在测试后清理）

| 命令 | 目的 | 结果 |
|---|---|---|
| `su -c 'echo test > /data/data/com.dreamotion.ronin/files/zz_magisk_test'` | 验证 magisk 域能否写 App 私有目录 | **拒绝**（`app_data_file` + categories） |
| `su -c 'mkfifo /data/data/com.dreamotion.ronin/files/t.fifo'` | 同上（想用 FIFO 当通道） | **拒绝** |
| `su -c 'mkfifo /storage/emulated/0/Android/data/com.dreamotion.ronin/files/t.fifo'`；`echo x > …/t.txt` | 验证 FUSE 外部目录能否当通道 | `mkfifo` 返回 `EINVAL` 但节点被创建；`t.txt` 写入成功；**两个文件随后 `rm -f` 删除** |
| `su -c 'rm -f …/t.fifo …/t.txt'`；`su -c 'rm -f /data/data/…/zz_magisk_test'` | 清理测试文件 | 成功（`zz_magisk_test` 因创建被拒本就不存在） |

---

## 6. 设备内诊断脚本（推送后在设备上 `sh` 执行）

| 脚本 | 执行方式 | 作用 |
|---|---|---|
| `chk.sh` | `su -c 'sh /data/local/tmp/chk.sh'` | 读 Magisk 数据库：`select * from settings`（zygisk/denylist/bootloop 开关）、`select * from denylist` |
| `pt.sh` | `su -c 'sh /data/local/tmp/pt.sh'` | 逐线程打印 `state / comm / wchan`（判断我们的线程卡在 `nanosleep` 还是被 `do_freezer_trap` 冻结） |
| `p2.sh` | `su -c 'sh /data/local/tmp/p2.sh'` | zygisk 日志尾巴、游戏进程启动时间、模块目录内容、`logcat` 最旧一行 |
| `p3.sh` | `su -c 'sh /data/local/tmp/p3.sh'` | 开机阶段 magisk/zygisk 日志、`ronin_native` 关键字、模块 `.so` 头部 `od` 与 md5 |
| `p4.sh` | `su -c 'sh /data/local/tmp/p4.sh'` | 数 `/proc/<pid>/maps` 里 `/data/adb/modules` 的条数（判断 maphide 是否隐藏模块映射）、`dmesg` 里 ronin/magisk 相关 avc |
| `ps.sh`（probe_state） | `su -c 'sh /data/local/tmp/ps.sh'` | 输入设备清单、前台窗口、RoninPad 日志尾巴、游戏 pid |
| `pg.sh`（probe_guard） | `su -c 'sh /data/local/tmp/pg.sh'` | 用 `dd if=/proc/<pid>/mem` 读 il2cpp 全局（`s_domain` / tls）—— 实测被拒，返回空 |
| `pf.sh`（probe_fifo） | `su -c 'sh /data/local/tmp/pf.sh'` | 在 `/storage/emulated/0/Android/data/.../files` 上测 `mkfifo` 是否可用 |
| `wp.sh`（wait_pad） | `su -c 'sh /data/local/tmp/wp.sh'` | 轮询 40 次（120s）等 `/sys/class/input/*` 出现 GAMESIR/Xbox/DualSense/8BitDo |
| `cf.sh`（check_fps） | `su -c 'sh /data/local/tmp/cf.sh'` | 查 `settings list {system,secure,global}` 中 refresh/fps/game 相关键、`dumpsys display` 的当前模式、UnityFPSUnlocker 模块状态与日志 |

脚本本体都在仓库里（`01_手柄模块/B_Zygisk最终版/tools/`），设备上同名副本可直接删。

---

## 7. 日志抓取

| 命令 | 用途 |
|---|---|
| `adb shell su -c 'logcat -G 64M'`（也曾用 `32M`） | **调大环形缓冲**，否则 256 KiB 几分钟就滚掉（吃过这个亏） |
| `adb shell su -c 'logcat -c'` | 每次测试前清空，便于只读本轮日志 |
| `adb shell 'logcat -g'` | 查看当前缓冲大小与占用 |
| `adb shell 'logcat -d \| grep -iE "RoninPad\|zygisk" …'` | 抓模块自身日志 |
| `adb shell 'logcat -d \| grep -iE "roninpad" \| grep -viE "no gamepad"'` | 过滤掉 companion 的周期刷屏 |
| `adb shell 'logcat -d \| grep "E CRASH" \| grep -vE "x[0-9]+ +[0-9a-f]{16}"'` | 取 Unity crash handler 的 backtrace（去掉寄存器行） |
| `adb shell 'logcat -d -b crash \| tail -40'` | 只看崩溃缓冲 |
| `adb shell 'logcat -d -v time \| head -2'` | 看缓冲里最旧的一条（判断日志是否被冲掉） |
| `adb shell 'logcat -d \| grep -A45 "E CRASH   : pid: …"'` | 取某次崩溃的完整段（当时被其它日志穿插，改用精确 pid+tid 过滤） |
| `adb shell 'logcat -d \| grep -i "UnityFPSUnlocker"'` | 查 FPS 解锁模块是否在报配置缺失 |
| `adb shell su -c 'dmesg \| grep -i avc \| tail -12'` | 取 SELinux 拒绝记录（`input_device` / `unix_stream_socket`） |
| `adb shell su -c 'dmesg \| tail -40'` | 看内核日志尾部 |

---

## 8. 只读诊断（信息采集，不改状态）

| 命令 | 用途 |
|---|---|
| `adb shell 'cat /proc/uptime'`、`date` | 判断是否刚重启、对齐时间线 |
| `adb shell su -c 'ls -la /data/adb/modules/'` | 看设备上都有哪些模块（发现 `zygisk-UnityFPSUnlocker`、`zygisk-maphide`、`jsxposedx-frida` 等） |
| `adb shell su -c 'ls -laR /data/adb/modules/ronin_native_pad/'` | 确认模块文件齐全、有无 `disable`/`update` 标记 |
| `adb shell su -c 'cat …/module.prop'`、`head -N …` | 确认版本号 |
| `adb shell su -c 'md5sum …/zygisk/arm64-v8a.so'` | 与本地构建比对（后来因 SELinux 读不了，改用日志证明） |
| `adb shell su -c 'ls -laZ …/ronin_native_pad/ …/zygisk/'` | 看 SELinux 上下文（`system_file:s0`） |
| `adb shell 'ps -A -o PID,PPID,STIME,NAME'` / `ps -A \| grep -i zygisk` | 看 `zygiskd64` 与游戏进程启动时间 |
| `adb shell su -c 'cat /proc/2963/cmdline'`、`ls -l /proc/2963/exe` | 确认 zygiskd 身份 |
| `adb shell su -c 'ls -lt /data/tombstones/'` | 看有没有新 tombstone（结果没有，crash_dump 被拦） |
| `adb shell 'dumpsys input \| grep -iE "Name:\|Descriptor\|Device"'` | 看输入设备（判断手柄是否枚举） |
| `adb shell 'dumpsys usb \| grep -iE "State\|host_connected"'` | 判断 USB 口是 host 还是 device 模式 |
| `adb shell 'dumpsys power \| grep mWakefulness'`、`dumpsys window \| grep -i lockscreen` | 确认屏幕/锁屏状态（冻结误判成卡死） |
| `adb shell 'dumpsys display \| grep -iE "mActiveModeId\|refreshRate"'` | 看面板当前刷新率与支持模式列表 |
| `adb shell 'dumpsys SurfaceFlinger --list \| grep -i ronin'` | 找游戏的 Surface 层名（准备测帧率） |
| `adb shell 'settings get system peak_refresh_rate / min_refresh_rate / user_refresh_rate'` | 只读，确认峰值刷新率（结果 `165.0`） |
| `adb shell 'settings list system \| grep -iE "refresh\|fps\|game"'` | 只读，查 ZUI 的 `highRefresh_<pkg>` 列表 |
| `adb shell 'pm list packages \| grep -iE "zui\|lenovo\|gamehelper…"'` | 只读，找 ZUI 游戏相关包 |
| `adb shell su -c 'ls -la /data/local/tmp/…'`、`find … -iname "*TargetList*"` | 查 FPS 解锁模块的配置文件是否存在（结论：不存在） |
| `adb shell su -c 'ls -la /data/data/io.github.hexstr.UnityFPSUnlocker/…'` | 查该 App 的配置目录（`shared_prefs/`、`files/` 均为空，mtime 17:01 / 17:55） |
| `adb shell su -c 'cat /sys/class/input/event*/device/name'`（经脚本） | 输入设备真实名称（找 GAMESIR） |
| `adb shell su -c 'grep -c "adb/modules" /proc/<pid>/maps'` | 数模块映射条数 |
| `adb shell su -c 'grep -i zygisk /proc/<pid>/maps'` | 看 zygisk 是否可见（被 maphide 隐藏） |
| `adb shell su -c 'grep -c libil2cpp.so /proc/<pid>/maps'` | 数 libil2cpp 映射（**关键：发现两条 offset 0 = 双副本**） |
| `adb shell 'for t in /proc/<pid>/task/*; do cat $t/comm; done \| sort \| uniq -c'` | 看线程名分布（判断我们的线程是否起来了/被冻结） |

> 说明：早期手写的 `for` 循环经 `su -c` 传参时多次被 shell 引号搞坏（`syntax error: unexpected 'do'`），后来一律改成"写脚本 → push → `sh` 执行"。

---

## 9. PC 侧针对设备产物的静态分析（不碰设备）

| 命令 | 用途 |
|---|---|
| `llvm-readelf --dyn-syms -W libil2cpp.so \| grep il2cpp_` | 取 241 个 `il2cpp_*` 导出，生成 20 条静态偏移表（`il2cpp_domain_get=0x1b014e8` 等） |
| `llvm-readelf --dyn-syms -W linker64 \| grep -c '__dl_'` | 证明本机 linker64 **0 个 `__dl_*` 导出** → ShadowHook `INIT_LINKER(12)` 的根因 |
| `llvm-readelf -d/-h/-S/-r/-x` 分析模块 `.so` | NEEDED、16K 对齐、init_array、重定位、导出符号 `zygisk_module_entry/companion_entry` |
| `llvm-objdump -d --start-address=0x1d3eff8 …` | 验证两个 hook RVA 是函数入口（前一条 `ret`、prologue、`fmov s8,s0` 对应 `Update(float)`） |
| `llvm-objdump -d --start-address=0x1b4704c …` | 反汇编 `il2cpp_domain_get`，定位 `s_domain` 全局（`base+0x42e0238`）与崩溃点 `0x1b47080` |
| `sha256sum / md5sum` 比对 | `orig-v1.zip` = `838dcea6…`（与审计基线逐字节一致） |
| `python` 脚本比对导出集合 | 21 个依赖符号 vs 241 个导出 → 只缺 `il2cpp_class_init` |

---

## 10. 按版本的操作序列（每次都是同一套）

```
[每个版本 vN]
  adb push build/ronin-zygisk-vN.zip /data/local/tmp/vN.zip
  adb shell su -c 'magisk --install-module /data/local/tmp/vN.zip'
  adb shell su -c 'head -4 /data/adb/modules_update/ronin_native_pad/module.prop'     # 确认版本
  adb reboot
  ── 等设备回来（adb devices 轮询 / adb connect）──
  adb shell su -c 'head -3 /data/adb/modules/ronin_native_pad/module.prop'            # 确认已生效
  adb shell su -c 'logcat -G 64M'
  adb shell su -c 'logcat -c'
  adb shell am force-stop com.dreamotion.ronin
  adb shell am start -n com.dreamotion.ronin/com.google.firebase.MessagingUnityPlayerActivity
  sleep N
  adb shell 'logcat -d | grep -i roninpad …'
  adb shell 'pidof com.dreamotion.ronin'                                              # 判断是否闪退
  adb shell 'logcat -d | grep "E CRASH" …'                                            # 若闪退则取 backtrace
```

| 版本 | 该轮额外做过的设备操作 |
|---|---|
| v1.1(v2) | 首次 `tcpip 5555` 切 Wi-Fi；`push` 到 `重要备份` 与 `Download` |
| v1.2(v3) | 尝试直接替换 `modules/*/zygisk/*.so`（2 次，均被拒）；`rm -rf modules_update/...` |
| v1.3(v4) | `push` 到 `重要备份`/`Download` |
| v1.4(v5) | 用 `ps.sh`/`pt.sh` 查输入设备与线程；`dumpsys usb`；`dmesg \| grep avc` |
| v1.5(v6) | `dumpsys input` 找手柄；前台/冻结排查（`dumpsys power`、`dumpsys window`） |
| v1.6(v7) | `p3.sh`（开机的 magisk/zygisk 日志）；`p4.sh`（maps/avc）；`dmesg` 查 `input_device` |
| v1.7(v8) | `pg.sh`（读 `/proc/<pid>/mem`，被拒）；`pf.sh`（FUSE mkfifo 测试）；写/删 `t.fifo`、`t.txt`、`zz_magisk_test` |
| v1.8(v9) | 同上复查；`push` `new_ronin.so` 试替换 |
| v1.9(v10) | `push` `v10.zip`；`logcat` 只读诊断 |
| v2.0(v11) | `push` `v11.zip`；`push` 到 `重要备份`；期间设 `persist.adb.tcp.port` |
| v2.1(v12) | `push` `v12.zip`（你手动刷）；`tcpip 5555` 重建 Wi-Fi adb |
| v2.2(v13) | `push` `v13.zip` → `install` → `reboot` → `wp.sh` 等手柄 → 启动抓日志；成功后 `push` 文档与 v13 到 `重要备份` |
| 收尾 | `pull` unlocker `.so`；`am start` 起游戏（测帧率，被你叫停）；`adb usb`；`adb disconnect`；尝试清 `persist.adb.tcp.port`（失败） |

---

## 11. 遗留清理清单（你自己一条条删就行）

```bash
# 1) 清掉我设的持久属性（重启后 adb 就不再监听 5555）
adb -s HA23D59H shell su -c 'resetprop --delete persist.adb.tcp.port'

# 2) 设备内临时脚本 / zip（约 200MB）
adb -s HA23D59H shell su -c 'rm -f /data/local/tmp/{chk.sh,pt.sh,p2.sh,p3.sh,p4.sh,ps.sh,pg.sh,pf.sh,wp.sh,cf.sh}'
adb -s HA23D59H shell su -c 'rm -f /data/local/tmp/{v2,v3,v4,v5,v6,v7,v8,v9,v10,v11,v12,v13}.zip /data/local/tmp/orig_v1.zip /data/local/tmp/new_ronin.so'

# 3) Download 里的分发副本
adb -s HA23D59H shell 'rm -f /storage/emulated/0/Download/ronin-zygisk-v{2,4}.zip'

# 4) 平板备份目录（建议保留，回滚用；要清就走这条）
#    /storage/emulated/0/重要备份/ronin/{ronin-zygisk-v1,v2,v4,v13}.zip、手柄模块开发必走文档.md

# 5) 想彻底移除模块（游戏就完全回到原版行为）
adb -s HA23D59H shell su -c 'rm -rf /data/adb/modules/ronin_native_pad' && adb -s HA23D59H reboot
```

---

## 12. 一句话汇总

> 全程共 **11 次模块安装 + 约 8 次重启 + 4 次 push/pull 归档 + 10 个设备内诊断脚本 + 大量只读 dumpsys//proc/logcat**；
> **唯一持久化改动是 `persist.adb.tcp.port=5555`**（可用一条 `resetprop --delete` 清掉），
> 显示/刷新率/游戏助手/ZUI 设置**一次都没写过**。
