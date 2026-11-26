# 02 · 金币 / 玉石 / 体力 / 轮回 的本地修改

> 单机学习版 · 本地内存结构验证。只研究客户端内存，不涉及在线对战、商业服务或付费绕过。
> 目标：`com.dreamotion.ronin` 2.20.780 / arm64-v8a / Unity 6（il2cpp, metadata v39）

## 入口文档

- **`交接手册.md`** —— 环境、运行通道、当前状态、脚本清单、注意事项（先读这个）
- `Il2cpp_GoldTrace.js` —— 金币增减追踪脚本（定位写入点用）

## 运行方式

游戏**必须在前台**（Unity 在后台会暂停，主线程钩子不执行），gadget 监听 `127.0.0.1:27099`：

```bat
adb -s 192.168.31.52:5555 forward tcp:27099 tcp:27099
cd /d D:\code\ronin
.\.venv\Scripts\python.exe "02_金币玉石体力轮回\tools\currency_lock_keep.py"
```

> 脚本已改为**自动定位仓库根**（向上找含 `logs/` 的目录），从任何 CWD 启动都能正确读写 `logs/`。

## 脚本一览（`tools/`）

| 脚本 | 作用 |
|---|---|
| `currency_lock_keep.py` | 常驻锁定数值（默认 `999999/88888/8888/8888`），约 1 小时会话 |
| `currency_lock_watch.py` | 锁定 + 每次写入打日志（观察被谁改回去） |
| `currency_watch.py` | 只观察不修改 |
| `currency_set.js` | 底层：按类/字段名设值（被上面几个 py 引用） |
| `currency_methods.js` | 枚举与货币相关的类/方法 |
| `currency_rva.js` | 输出当前版本的类/方法/字段 RVA（换版本先跑这个） |
| `read_currency.js` / `read_extra.js` | 只读取当前值（含扩展字段） |
| `find_currency_owner.js` | 反向找"谁持有这个数值"（对象/静态字段归属） |
| `find_item_fields.js` | 物品/货币字段结构枚举 |
| `persist_probe.py/.js` | 验证修改是否能持久化（存档/重登） |
| `save_probe.py/.js` | 存档结构探测（字段类型/偏移/写入时机） |

日志：`<仓库根>/logs/currency_*.log`、`logs/shop_inspect.txt`、`logs/item_types.txt`、`logs/persist_probe.log`、`logs/save_probe.log`。

## 通用注意事项

1. 每次游戏重启后 RVA/对象地址都会变 —— 脚本一律**按类名+字段名运行时解析**，不要写死地址。
2. 读到的都是**本地内存**；重启游戏即恢复。想"持久"必须先搞清存档写入路径（`save_probe`）。
3. 数值类型要看清（`int` / `long` / `double` 混用很常见），写错类型会读到垃圾值。
4. 与手柄模块互不干扰：两边可以同时注入，但排障时建议只开一边，避免日志混淆。
