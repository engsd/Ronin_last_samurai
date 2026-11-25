#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
bridge.py  《浪人：末代武士》原生手柄适配 - PC 端 ADB 输入监听 & Frida RPC 桥

流程：
  1) 读取 g7_keymap.json（热替换：改完重启本脚本即可）
  2) 自动定位 adb 设备（优先无线 192.168.x.x:5555）
  3) 建立 adb forward 到 gadget 端口（默认 27099），连上 frida remote device
  4) 加载 ronin_native_pad.js（在游戏主线程消费）
  5) 长驻读取 adb shell getevent -l <node>，把 EV_KEY DOWN/UP 查表转成动作，
     经 rpc script.exports.push_event(action) 毫秒级推入游戏
  6) Ctrl+C 安全退出：结束 getevent 子进程 + detach frida

依赖：pip install frida==<与 gadget 一致版本>；adb 在 PATH；设备已 root。
"""
import json
import os
import re
import subprocess
import sys
import time

import frida

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

BASE = os.path.dirname(os.path.abspath(__file__))
KEYMAP_PATH = os.path.join(BASE, "g7_keymap.json")
PAD_JS_PATH = os.path.join(BASE, "ronin_native_pad.js")


def log(*a):
    print("[%s]" % time.strftime("%H:%M:%S"), *a, flush=True)


# ---------- adb ----------
def list_devices():
    out = subprocess.run(["adb", "devices"], capture_output=True, text=True).stdout
    devs = []
    for ln in out.splitlines():
        ln = ln.strip()
        if not ln or ln.startswith("List of devices") or ln.startswith("*"):
            continue
        parts = ln.split()
        if len(parts) >= 2 and parts[1] == "device":
            devs.append(parts[0])
    return devs


def pick_serial():
    devs = list_devices()
    if not devs:
        log("!! 没有可用的 adb 设备"); sys.exit(1)
    # 优先无线设备（含冒号）
    wireless = [d for d in devs if ":" in d]
    serial = wireless[0] if wireless else devs[0]
    log("adb 设备:", devs, "-> 使用:", serial)
    return serial


def adb(serial, *args, **kw):
    return subprocess.run(["adb", "-s", serial, *args], **kw)


def detect_node(serial, keyword, fallback):
    """解析 getevent -p，按设备名精确/包含匹配找到主手柄节点。"""
    try:
        out = adb(serial, "shell", "su -c 'getevent -p'", capture_output=True, text=True, timeout=15).stdout
    except Exception as e:
        log("detect_node 失败:", e); return fallback
    node = None; nm = None
    for ln in out.splitlines():
        m = re.match(r"add device \d+:\s+(/dev/input/event\d+)", ln.strip())
        if m:
            node = m.group(1); nm = None
            continue
        m = re.search(r'name:\s+"(.*)"', ln)
        if m:
            nm = m.group(1)
            if nm == keyword:
                return node
            if keyword in nm and "Consumer Control" not in nm:
                fallback = node
    return fallback or node


# ---------- frida ----------
def connect_gadget(serial, port, js_path):
    adb(serial, "forward", "tcp:%d" % port, "tcp:%d" % port, capture_output=True)
    addr = "127.0.0.1:%d" % port
    dev = frida.get_device_manager().add_remote_device(addr)
    procs = dev.enumerate_processes()
    if not procs:
        log("!! gadget 没有返回进程"); sys.exit(1)
    pid = procs[0].pid
    log("连接 gadget %s -> pid %s (%s)" % (addr, pid, procs[0].name))
    session = dev.attach(pid)
    script = session.create_script(open(js_path, encoding="utf-8").read())
    script.on("message", lambda m, d: log("JS:", m.get("description") or m.get("payload")))
    script.load()
    # 等脚本 ready
    for _ in range(50):
        st = script.exports_sync.status()
        if st.get("ready"):
            log("脚本就绪 base=%s" % st.get("base"))
            log("已解析方法:", ",".join(sorted(st.get("resolved", {}).keys())))
            log("RVA:", json.dumps(st.get("rva", {})))
            break
        time.sleep(0.2)
    else:
        log("!! 脚本未就绪:", st)
    return session, script


# ---------- main ----------
def main():
    cfg = json.load(open(KEYMAP_PATH, encoding="utf-8"))
    bindings = cfg.get("bindings", {})
    aliases = cfg.get("aliases", {})
    port = int(cfg.get("gadget_port", 27099))
    keyword = cfg.get("device_keyword", "GAMESIR")

    serial = pick_serial()
    node = detect_node(serial, keyword, cfg.get("device_node"))
    if not node:
        log("!! 找不到手柄节点"); sys.exit(1)
    log("手柄节点:", node)

    session, script = connect_gadget(serial, port, PAD_JS_PATH)

    # 长驻 getevent 流（adb shell 使用 pty -> getevent 行缓冲，延迟低）
    cmd = "su -c 'getevent -l %s'" % node
    log("启动事件流:", "adb shell", cmd)
    proc = subprocess.Popen(["adb", "-s", serial, "shell", cmd],
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                            text=True, bufsize=1, encoding="utf-8", errors="ignore")

    log("=== 就绪：手柄操作将实时映射到游戏（Ctrl+C 退出）===")
    n_ev = 0; n_push = 0
    key_re = re.compile(r"EV_KEY\s+(\w+)\s+(\S+)")
    try:
        for line in proc.stdout:
            line = line.rstrip("\r\n")
            m = key_re.search(line)
            if not m:
                continue
            name, val = m.group(1), m.group(2)
            if val == "DOWN":
                is_down = True
            elif val == "UP":
                is_down = False
            else:
                continue  # 忽略长按连发(2)
            name = aliases.get(name, name)
            b = bindings.get(name)
            if not b:
                continue
            n_ev += 1
            act = b.get("action")
            mode = str(b.get("mode", "TAP")).upper()
            if mode == "HOLD":
                out_action = act + ("_DOWN" if is_down else "_UP")
            else:
                out_action = act if is_down else None
            if not out_action:
                continue
            t0 = time.perf_counter()
            try:
                script.exports_sync.push_event(out_action, 1 if is_down else 0)
            except Exception as e:
                log("push 失败:", e); continue
            dt = (time.perf_counter() - t0) * 1000
            n_push += 1
            log("%-12s %-4s -> %-12s (push %.1fms)  [ev=%d]" %
                (name, "DOWN" if is_down else "UP", out_action, dt, n_ev))
    except KeyboardInterrupt:
        log("收到 Ctrl+C，退出中...")
    finally:
        try:
            proc.terminate()
        except Exception:
            pass
        try:
            session.detach()
        except Exception:
            pass
        log("已退出。push 次数=%d" % n_push)


if __name__ == "__main__":
    main()
