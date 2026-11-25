#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
bridge.py  《浪人：末代武士》原生手柄适配 - PC 端 ADB 输入监听 & Frida RPC 桥 (v2)

特性：
  - 读取 g7_keymap.json（热替换；改完重启本脚本）
  - 自动定位 adb 设备（优先无线 x.x.x.x:5555）
  - 连接 gadget（adb forward -> frida remote），加载 ronin_native_pad.js
  - 长驻读取 getevent：EV_KEY -> 动作；EV_ABS(摇杆/十字键) -> stick() 下发
  - 手柄热插拔：没插就等待，插上自动按设备名找新节点并开始监听
  - Ctrl+C 安全退出

依赖：pip install frida==<与设备 gadget 一致版本>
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
    wireless = [d for d in devs if ":" in d]
    serial = wireless[0] if wireless else devs[0]
    log("adb 设备:", devs, "-> 使用:", serial)
    return serial


def adb(serial, *args, **kw):
    return subprocess.run(["adb", "-s", serial, *args], **kw)


def node_exists(serial, node):
    if not node:
        return False
    try:
        out = adb(serial, "shell", "su -c 'test -e %s && echo Y'" % node,
                  capture_output=True, text=True, timeout=8).stdout
        return "Y" in out
    except Exception:
        return False


def detect_node(serial, keyword, fallback):
    """解析 getevent -p，按设备名找主手柄节点；找不到返回 None（等待热插拔）。"""
    try:
        out = adb(serial, "shell", "su -c 'getevent -p'",
                  capture_output=True, text=True, timeout=12).stdout
    except Exception:
        return None
    node = None
    cur = None
    for ln in out.splitlines():
        m = re.match(r"add device \d+:\s+(/dev/input/event\d+)", ln.strip())
        if m:
            cur = m.group(1); continue
        m = re.search(r'name:\s+"(.*)"', ln)
        if m:
            nm = m.group(1)
            if nm == keyword:
                return cur
            if keyword in nm and "Consumer Control" not in nm:
                node = cur
    return node


# ---------- frida ----------
def connect_gadget(serial, port, js_path):
    adb(serial, "forward", "tcp:%d" % port, "tcp:%d" % port, capture_output=True)
    addr = "127.0.0.1:%d" % port
    dev = frida.get_device_manager().add_remote_device(addr)
    procs = dev.enumerate_processes()
    if not procs:
        log("!! gadget 没有返回进程（游戏是否在运行？）"); sys.exit(1)
    pid = procs[0].pid
    log("连接 gadget %s -> pid %s (%s)" % (addr, pid, procs[0].name))
    session = dev.attach(pid)
    script = session.create_script(open(js_path, encoding="utf-8").read())

    def on_msg(m, d):
        if m.get("type") == "error":
            log("JS ERROR:", m.get("description"))
        elif m.get("type") == "send":
            p = m.get("payload")
            if isinstance(p, dict) and p.get("type") == "popup":
                log("属性卡片弹窗打开，候选数 =", p.get("count"))
            else:
                log("JS EVENT:", p)
        else:
            log("JS:", m.get("description") or m.get("payload"))
    script.on("message", on_msg)
    script.load()
    for _ in range(60):
        st = script.exports_sync.status()
        if st.get("ready"):
            log("脚本就绪 base=%s" % st.get("base"))
            log("已解析:", ",".join(sorted(st.get("resolved", {}).keys())))
            break
        time.sleep(0.2)
    else:
        log("!! 脚本未就绪:", st)
    return session, script


# ---------- 事件流 ----------
def stream_events(serial, node, script, bindings, aliases):
    """返回 True 表示正常 Ctrl+C 结束；False 表示流中断（需重试）。"""
    cmd = "su -c 'getevent -l %s'" % node
    log("开始监听:", node)
    try:
        proc = subprocess.Popen(["adb", "-s", serial, "shell", cmd],
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                text=True, bufsize=1, encoding="utf-8", errors="ignore")
    except Exception as e:
        log("启动事件流失败:", e); return False

    key_re = re.compile(r"EV_KEY\s+(\w+)\s+(\S+)")
    abs_re = re.compile(r"EV_ABS\s+(\w+)\s+([0-9a-fA-F]+)")
    axis = {"ABS_X": 0.0, "ABS_Y": 0.0, "ABS_HAT0X": 0.0, "ABS_HAT0Y": 0.0}
    last = [None, None]

    def s32(v):
        return v - 0x100000000 if v & 0x80000000 else v

    def push_stick():
        hx, hy = axis["ABS_HAT0X"], axis["ABS_HAT0Y"]
        if hx != 0.0 or hy != 0.0:
            ex, ey = hx, hy
        else:
            ex, ey = axis["ABS_X"] / 127.0, axis["ABS_Y"] / 127.0
        ex = max(-1.0, min(1.0, ex)); ey = max(-1.0, min(1.0, ey))
        qx, qy = round(ex, 1), round(ey, 1)
        if [qx, qy] != last:
            last[0], last[1] = qx, qy
            try:
                script.exports_sync.stick(qx, qy)
            except Exception:
                pass

    try:
        for line in proc.stdout:
            line = line.rstrip("\r\n")
            ma = abs_re.search(line)
            if ma:
                nm, hexv = ma.group(1), int(ma.group(2), 16)
                if nm in axis:
                    axis[nm] = float(s32(hexv))
                push_stick()
                continue
            m = key_re.search(line)
            if not m:
                continue
            name, val = m.group(1), m.group(2)
            if val == "DOWN":
                is_down = True
            elif val == "UP":
                is_down = False
            else:
                continue
            name = aliases.get(name, name)
            b = bindings.get(name)
            if not b:
                continue
            act = b.get("action")
            mode = str(b.get("mode", "TAP")).upper()
            out_action = (act + ("_DOWN" if is_down else "_UP")) if mode == "HOLD" else (act if is_down else None)
            if not out_action:
                continue
            t0 = time.perf_counter()
            try:
                script.exports_sync.push_event(out_action, 1 if is_down else 0)
            except Exception as e:
                log("push 失败:", e); continue
            log("%-12s %-4s -> %-12s (%.1fms)" %
                (name, "DOWN" if is_down else "UP", out_action, (time.perf_counter() - t0) * 1000))
    except KeyboardInterrupt:
        try:
            proc.terminate()
        except Exception:
            pass
        return True
    try:
        proc.terminate()
    except Exception:
        pass
    return False


def main():
    cfg = json.load(open(KEYMAP_PATH, encoding="utf-8"))
    bindings = cfg.get("bindings", {})
    aliases = cfg.get("aliases", {})
    port = int(cfg.get("gadget_port", 27099))
    keyword = cfg.get("device_keyword", "GAMESIR")
    fallback = cfg.get("device_node")

    serial = pick_serial()
    session, script = connect_gadget(serial, port, PAD_JS_PATH)
    try:
        log("摇杆配置:", script.exports_sync.set_config(cfg.get("stick", {})))
    except Exception as e:
        log("set_config 失败:", e)

    log("=== 就绪：手柄操作 -> 游戏（Ctrl+C 退出）。等待手柄接入... ===")
    try:
        while True:
            node = detect_node(serial, keyword, fallback)
            if not node:
                log("未找到手柄，2 秒后重试（请插上 G7）...")
                time.sleep(2)
                continue
            done = stream_events(serial, node, script, bindings, aliases)
            if done:
                break
            log("事件流中断，2 秒后重试...")
            time.sleep(2)
    finally:
        try:
            session.detach()
        except Exception:
            pass
        log("已退出。")


if __name__ == "__main__":
    main()
