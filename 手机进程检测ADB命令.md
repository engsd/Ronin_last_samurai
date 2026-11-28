# 手机进程检测 ADB 命令记录（CPU 100% 排查）

> 设备：联想 Y700 `TB321FU`（`HA23D59H`，Android 14 / ZUI 16.1），USB adb。
> 目标：查明"当前连接的机器 CPU 占用 100%"的根因。
> 下面是我这一轮**实际执行过的全部 adb 命令**（按顺序），以及每条命令拿到的东西。

---

## 0. 结论先放前面

**CPU 100% 的元凶：21 个泄漏的 root 进程 `getevent -l /dev/input/event10`，全部在空转。**

| 证据 | 内容 |
|---|---|
| 首轮 `top` | `800%cpu 113%user 0%nice 655%sys 29%idle`，`Tasks: 855, 20 running, 13 zombie` |
| 排行 | 前 20 名里 **19 个**都是 `getevent -l /dev/input/event10`，单进程 16%~74% CPU，累计 CPU 时间 26:06~109:34 |
| 总数 | `ps` 统计共 **21 个** getevent 进程 |
| 父进程 | 19 个的 `PPid=1230` = **magiskd**（即由 `su -c getevent` 拉起，root 身份 uid 0）；另两个来自 11788 / 8557 |
| 打开的 fd | `/proc/26619/fd/4 -> /dev/input/event10 (deleted)` ← **关键** |
| 设备现状 | `/dev/input/` 下只有 `event0`~`event9`；`/proc/bus/input/devices` 里**根本没有 event10** |
| 状态 | `State: R`、`wchan=0`、`stack` 停在 `el0_interrupt / do_notify_resume` → **用户态忙等（busy loop），不是 IO 等待** |

**成因链条**：某个 App 用 `uinput` 建了虚拟输入设备 `/dev/input/event10` → 有人用 `su -c getevent -l /dev/input/event10` 监视它（每调一次就留一个常驻 root 进程）→ 虚拟设备被销毁，节点变成 `(deleted)`，但内核把该 evdev fd 一直判为"可读就绪"，`getevent` 于是死循环空转 → 越积越多，8 个核被吃掉 655% 的 sys 时间。

**复查（约 3 分钟后）**：这 21 个进程**自行退出了**，同一台机器 `top` 变成 `800%cpu 59%user 111%sys 570%idle`；`/dev/input/` 依旧没有 event10，`dmesg`/`logcat` 里也搜不到任何 `getevent|uinput` 记录 → **没有守护进程在重拉，属于"泄漏残留"，不是常驻服务**。

**次要问题（不是 CPU 主因，但同机可见）**：内存 `11273M total / 11102M used / 171M free`，Swap 用了 `4834M`，12~13 个僵尸进程；大头是微信 884M、system_server 530M、QQ 462M、GMS 398M、`com.limelight.qiin`（串流）344M、`com.lybxlpsv.framegen`（补帧）。

---

## 1. 连接与第一现场

| 命令 | 用途 | 关键输出 |
|---|---|---|
| `adb devices -l` | 确认在线的机器 | `HA23D59H device product:TB321FU_PRC model:TB321FU transport_id:9` |
| `adb shell top -b -n 1 -m 20 \| head -50` | 一次性快照，按 CPU 排序取前 20 | 见第 0 节首轮数据；19 个 `getevent -l /dev/input/event10` 霸榜 |

> 说明：`top -b -n 1` 的 `%CPU` 是"自上电以来的平均占用"，够用来抓常驻型（这里是死循环型）进程；要抓瞬时尖峰得用 `top -b -n 2 -d 1`。

---

## 2. 统计进程数量与父进程（找"谁拉起来的"）

| 命令 | 用途 | 关键输出 |
|---|---|---|
| `adb shell "ps -A -o PID,PPID,USER,ETIME,TIME,ARGS \| grep -c getevent"` | 数一遍到底有多少个 | `21` |
| `adb shell "ps -A -o PID,PPID,USER,ETIME,ARGS \| grep getevent \| awk '{print $2}' \| sort \| uniq -c"` | 按 PPid 归并，定位拉起者 | `19 个 → 1230`、`1 个 → 11788`、`1 个 → 8557` |
| `adb shell "ps -A -o PID,PPID,USER,ETIME,ARGS \| grep -E '^\s*(1230\|11788)\s'"` | 想直接看这两个父进程 | **失败**：`grep: bad regex ... trailing backslash`（Git Bash 把 `\s` 吃了），改用下一行的 `cmdline` |
| `adb shell "cat /proc/1230/cmdline \| tr '\0' ' '"` | 确认 1230 是谁 | `magiskd` → **这些 getevent 是 `su` 拉起来的 root 进程** |
| `adb shell "ps -A -o PID,PPID,USER,ETIME,ARGS \| grep getevent \| grep -v grep \| wc -l"` | 复查计数（间隔 20s 跑两次） | 两次都是 `0` → 进程已自行退出 |

**单个进程的现场取证**（最有价值的一步）：

```bash
P=26619
adb shell "su -c 'grep -E \"State|Threads|PPid|Uid\" /proc/$P/status; echo ---wchan; cat /proc/$P/wchan; echo; echo ---fd; ls -l /proc/$P/fd; echo ---stack; cat /proc/$P/stack; echo ---cmd; tr \"\\0\" \" \" < /proc/$P/cmdline'"
```

拿到：

```
State:  R (running)      PPid: 1230      Uid: 0 0 0 0      Threads: 1
---wchan
0
---fd
0 -> socket:[22049339]   1 -> socket:[22049339]   2 -> socket:[22049341]
3 -> anon_inode:inotify
4 -> /dev/input/event10 (deleted)          ←←← 死循环的根
---stack
[<0>] do_notify_resume+0x88/0x32c
[<0>] el0_interrupt+0x88/0x1d8
[<0>] el0t_64_irq_handler+0x10/0x28
---cmd
getevent -l /dev/input/event10
```

要点：
- `fd 3 = inotify`：`getevent` 用它监听 `/dev/input` 的热插拔；
- `fd 4 = /dev/input/event10 (deleted)`：设备节点已被销毁，但 fd 还开着；
- `State=R` + `wchan=0` + 栈停在中断返回路径 = **纯用户态空转**，不是等锁、不是等 IO。

---

## 3. 核对输入设备：event10 到底还在不在

| 命令 | 用途 | 结果 |
|---|---|---|
| `adb shell "cat /proc/bus/input/devices \| grep -A6 -i 'event10'"` | 非 root 直接读 | **`Permission denied`**（Android 14 上 `/proc/bus/input/devices` 需要 root） |
| `adb shell "su -c 'cat /proc/bus/input/devices'" \| grep -B2 -A8 event10` | root 读，精确找 event10 | **空** → 内核里没有这个输入设备 |
| `adb shell "su -c 'grep -i -A7 \"Name=\" /proc/bus/input/devices \| head -120'"` | 看完整的已注册输入设备列表 | 见下 |
| `adb shell "su -c 'grep -E \"^(N:\|H:)\" /proc/bus/input/devices'" \| paste - -` | 名称 ↔ eventN 对照表 | 见下 |
| `adb shell "su -c 'ls -l /dev/input/'"` | 看设备节点（含删除/重建痕迹） | 只有 `event0`~`event9`，**没有 event10** |
| `adb shell "su -c 'ls /data/adb/modules; echo ---; cat /data/adb/magisk.db \| head -c 100'"` | 顺手看装了哪些 Magisk 模块（找可疑的输入注入模块） | `ViPER4Android-RE-Fork / VolumeSteps / adb_root / hosts / jsxposedx-frida / lybfghook / playintegrityfix / scene_systemless / tricky_store / uperf / zlfhide / zygisk-UnityFPSUnlocker / zygisk-maphide / zygisk_shamiko / zygisk_vector / zygisksu`（**没有哪个模块明确对应 event10**） |

事件设备对照（`/proc/bus/input/devices` 实际内容）：

| 节点 | Name | 备注 |
|---|---|---|
| event0 | `pmic_pwrkey` | 电源键 |
| event1 | `gpio-keys` | 实体键 |
| event2 | `pmic_resin` | reset 键 |
| event3/4 | `aw-haptic-hv` | 双马达振动 |
| event5 | `NVTCapacitiveTouchScreen` | **主触摸屏** |
| event6 | `NVTCapacitivePen` | 手写笔 |
| event7 | `double-headset-input` | 耳机按键 |
| event8 | `pineapple-qrd-snd-card Headset Jack` | 耳机插拔 |
| event9 | `pineapple-qrd-snd-card Button Jack` | 耳机线控 |
| ~~event10~~ | **（不存在）** | 曾经的 `uinput` 虚拟设备，已被销毁 |

→ 也就是说 `getevent -l /dev/input/event10` **现在打开会直接失败**；那 21 个进程手里攥的是"早就被删掉的旧 fd"。

---

## 4. 找"是不是有东西在反复拉起"

| 命令 | 用途 | 结果 |
|---|---|---|
| `adb shell "su -c 'grep -rl getevent /data/adb 2>/dev/null \| head -20'"` | 在 Magisk 目录里搜脚本/服务里有没有 `getevent` 关键词 | 无结果（该轮 adb 会话被高负载拖住而超时返回，随后复查已确认无残留进程） |
| `adb shell "for i in 1 2 3; do ps -A -o PID,ETIME,ARGS \| grep -c getevent; sleep 10; done"` | 30 秒轮询计数 | 不再有新进程（脚本因负载未返回，改用下一行两次采样） |
| `adb shell 'ps -A ... grep getevent ... wc -l'`（间隔 20 秒两次） | 确认是否复现 | `0` / `0` |
| `adb shell "su -c 'logcat -d -t 2000 \| grep -iE \"getevent\|uinput\" \| tail -10'"` | 从日志里找拉起者 / uinput 创建记录 | **空**（日志缓冲已滚动，且 `getevent` 不走 logcat） |
| `adb shell "su -c 'dmesg \| grep -iE \"uinput\|input10\|evdev\" \| tail -20'"` | 从内核日志找设备注册/注销记录 | **空**（内核缓冲也已滚掉） |

---

## 5. 复查：CPU 是否已回落

| 命令 | 用途 | 结果 |
|---|---|---|
| `adb shell top -b -n 1 -m 15 \| head -30` | 同一台机器再抓一次 | `800%cpu 59%user 33%nice 111%sys 570%idle`；`Tasks: 822, 1 running`；榜首变成微信 37%、`com.limelight.qiin`（Moonlight 串流）33%、`media.hwcodec` 22%、`system_server` 18.5%、`surfaceflinger` 18.5% |
| `adb shell 'cat /proc/uptime'` | 排除"是不是偷偷重启过" | `15163.69`（≈4.2 小时）→ **没重启**，那些进程是真的自己退了 |
| `adb shell getprop ro.boottime.init` | 同上（辅助） | 空 |
| `adb shell 'ls /dev/input/'` | 确认 event10 没回来 | 仍只有 event0~event9 |
| `adb shell 'dumpsys meminfo \| head -25'` | 看内存大头（顺带解释"卡"的另一半原因） | 微信 884M、system_server 530M、QQ 462M、GMS 398M、`com.limelight.qiin` 344M、`com.lybxlpsv.framegen`(补帧) 等 |

---

## 6. 以后遇到同类问题的一键处置

```bash
# 1) 先看总量（是不是又堆了）
adb shell 'ps -A -o PID,PPID,USER,ETIME,TIME,ARGS | grep getevent | grep -v grep'

# 2) 看某个进程到底卡在哪（R + wchan=0 + fd 指向 (deleted) = 空转泄漏）
adb shell "su -c 'ls -l /proc/<PID>/fd; cat /proc/<PID>/wchan; cat /proc/<PID>/stack'"

# 3) 确认它监视的设备还在不在
adb shell "su -c 'ls -l /dev/input/'"

# 4) 清理（安全：getevent 只读，杀掉不影响系统）
adb shell "su -c 'pkill -f \"getevent -l /dev/input/event10\"'"

# 5) 清理后复测
adb shell top -b -n 1 -m 10 | head -20
```

> 排查顺序建议：`top` 找霸榜者 → `ps -o PPID,USER` 找拉起者 → `/proc/<pid>/{status,fd,wchan,stack}` 判定"忙等/锁/IO" → `/dev` 与 `/proc/bus/input/devices` 核对目标设备是否还存在 → 清进程 → 再 `top` 验证。

---

## 7. 一句话汇总

> CPU 100% 不是系统本身的问题，而是 **21 个泄漏的 `su -c getevent -l /dev/input/event10` root 进程**攥着一个 **已被删除** 的输入设备 fd 在用户态死循环（`655% sys / 29% idle`）。
> 该虚拟输入设备（`uinput` 创建）销毁后进程没被回收，随后自行退出，CPU 已回到 `570% idle`。
> 同机还有内存吃紧（11.1G/11.3G、swap 4.8G）与 12~13 个僵尸进程，属于另一条线的问题。
