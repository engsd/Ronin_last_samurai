#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
bridge.py  《浪人：末代武士》原生手柄适配 - PC 端 ADB 输入监听 & Frida RPC 桥 (v3)

特性：
  - 读取 g7_keymap.json（热替换；改完重启本脚本）
  - 自动定位 adb 设备（优先无线 x.x.x.x:5555）
  - 连接 gadget（adb forward -> frida remote），加载 ronin_native_pad.js
  - 游戏重启 / Frida 会话断开：自动重连新进程
  - 手柄热插拔：没插就等待，插上自动找新节点
  - EV_KEY -> 动作（TAP/HOLD/REPEAT）；EV_ABS(摇杆/十字键) -> stick()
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

SONG = ""  # 占位


class Reconnect(Exception):
    pass


def log(*a):
    print("[%s]" % time.strftime("%H:%M:%S"), *a, flush=True)


# ---------- adb ----------
def list_devices():
    try:
        out = subprocess.run(["adb", "devices"], capture_output=True, text=True, timeout=10).stdout
    except Exception:
        return []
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
        return None
    wireless = [d for d in devs if ":" in d]
    return wireless[0] if wireless else devs[0]


def adb(serial, *args, **kw):
    return subprocess.run(["adb", "-s", serial, *args], **kw)


def detect_node(serial, keyword):
    """解析 getevent -p，按设备名找主手柄节点；找不到返回 None。"""
    if not serial:
        return None
    try:
        out = adb(serial, "shell", "su -c 'getevent -p'",
                  capture_output=True, text=True, timeout=12).stdout
    except Exception:
        return None
    cur = None
    node = None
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
    if not serial:
        raise RuntimeError("no adb device")
    adb(serial, "forward", "tcp:%d" % port, "tcp:%d" % port, capture_output=True)
    addr = "127.0.0.1:%d" % port
    dev = frida.get_device_manager().add_remote_device(addr)
    procs = dev.enumerate_processes()
    if not procs:
        raise RuntimeError("gadget 未返回进程（游戏未运行或未注入）")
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
            elif isinstance(p, dict) and p.get("type") == "popup_ui":
                nodes = p.get("nodes", [])
                log("弹窗UI: count=%s radio=%s" % (p.get("count"), p.get("radio")))
                for nd in nodes[:60]:
                    if nd.get("radio") or nd.get("button"):
                        log("  UI d=%s name=%r radio=%s button=%s" % (nd.get("d"), nd.get("name"), nd.get("radio"), nd.get("button")))
            elif isinstance(p, dict) and p.get("type") == "card":
                log("选卡: index=%s / count=%s" % (p.get("index"), p.get("count")))
            else:
                log("JS EVENT:", p)
    script.on("message", on_msg)
    script.load()
    st = None
    for _ in range(80):
        st = script.exports_sync.status()
        if st.get("ready"):
            log("脚本就绪 base=%s 解析:%s" % (st.get("base"), ",".join(sorted(st.get("resolved", {}).keys()))))
            break
        time.sleep(0.2)
    if not st or not st.get("ready"):
        log("!! 脚本未就绪:", st)
        try:
            session.detach()
        except Exception:
            pass
        raise RuntimeError("script not ready")
    return session, script


# ---------- 事件流 ----------
def stream_events(serial, node, script, bindings, aliases):
    """返回 'exit' | 'session' | 'stream'。"""
    cmd = "su -c 'getevent -l %s'" % node
    log("开始监听:", node)
    try:
        proc = subprocess.Popen(["adb", "-s", serial, "shell", cmd],
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                text=True, bufsize=1, encoding="utf-8", errors="ignore")
    except Exception as e:
        log("启动事件流失败:", e)
        return "stream"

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
            except Exception as e:
                raise Reconnect("stick: %s" % e)

    result = "stream"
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
            if mode == "HOLD":
                out_action = act + ("_DOWN" if is_down else "_UP")
                outval = 1 if is_down else 0
            elif mode == "REPEAT":
                out_action = act + ("_REPEAT_START" if is_down else "_REPEAT_STOP")
                outval = (int(b.get("repeat_ms", 100)) if is_down else 0)
            else:
                out_action = act if is_down else None
                outval = 1
            if not out_action:
                continue
            t0 = time.perf_counter()
            try:
                script.exports_sync.push_event(out_action, outval)
            except Exception as e:
                raise Reconnect("push: %s" % e)
            log("%-12s %-4s -> %-12s (%.1fms)" %
                (name, "DOWN" if is_down else "UP", out_action, (time.perf_counter() - t0) * 1000))
    except Reconnect as e:
        log("Frida 会话失效:", e)
        result = "session"
    except KeyboardInterrupt:
        result = "exit"
    finally:
        try:
            proc.terminate()
        except Exception:
            pass
    return result


def main():
    cfg = json.load(open(KEYMAP_PATH, encoding="utf-8"))
    bindings = cfg.get("bindings", {})
    aliases = cfg.get("aliases", {})
    port = int(cfg.get("gadget_port", 27099))
    keyword = cfg.get("device_keyword", "GAMESIR")

    serial = pick_serial()
    if not serial:
        log("!! 没有 adb 设备"); sys.exit(1)
    log("adb 设备:", serial)

    session = None
    script = None
    try:
        while True:
            if session is None:
                serial = pick_serial() or serial
                try:
                    session, script = connect_gadget(serial, port, PAD_JS_PATH)
                    try:
                        log("摇杆配置:", script.exports_sync.set_config(cfg.get("stick", {})))
                    except Exception:
                        pass
                except Exception as e:
                    log("连接失败，2s 重试:", e)
                    session = None; script = None
                    time.sleep(2)
                    continue

            node = detect_node(serial, keyword)
            if not node:
                log("未找到手柄，2 秒后重试（插上 G7）...")
                time.sleep(2)
                continue

            r = stream_events(serial, node, script, bindings, aliases)
            if r == "exit":
                break
            if r == "session":
                try:
                    session.detach()
                except Exception:
                    pass
                session = None; script = None
                log("会话已断开，准备重连...")
                time.sleep(2)
            # r == "stream": 复用同一 session，重新找节点/重启流
    finally:
        try:
            if session is not None:
                session.detach()
        except Exception:
            pass
        log("已退出。")


if __name__ == "__main__":
    main()
