import frida, time, sys, os
import os as _os
def _find_root():
    d = _os.path.dirname(_os.path.abspath(__file__))
    while d and not _os.path.isdir(_os.path.join(d, 'logs')):
        p = _os.path.dirname(d)
        if p == d: break
        d = p
    return d
ROOT = _find_root()
def P(*a): return _os.path.join(ROOT, *a)

LOG = open(P("logs","live_test.log"), "a", encoding="utf-8", buffering=1)
def log(*a):
    s = "[%s] " % time.strftime("%H:%M:%S") + " ".join(str(x) for x in a)
    print(s, flush=True); LOG.write(s + "\n")

def main():
    src = open(P("01_手柄模块","A_Frida原型","ronin_native_pad.js"), encoding="utf-8").read()
    dev = frida.get_device_manager().add_remote_device("127.0.0.1:27099")
    procs = dev.enumerate_processes()
    pid = procs[0].pid
    log("attach pid", pid)
    s = dev.attach(pid)
    sc = s.create_script(src)
    sc.on("message", lambda m, d: log("JSERR", m.get("description")) if m.get("type") == "error" else None)
    sc.load()
    log("script loaded, waiting for battle...")

    st = None
    deadline = time.time() + 300
    while time.time() < deadline:
        st = sc.exports_sync.status()
        if st.get("handler") and (st.get("updates", 0) > 5 or st.get("ticks", 0) > 5):
            log("BATTLE DETECTED handler=%s updates=%s ticks=%s" % (st["handler"], st["updates"], st["ticks"]))
            break
        time.sleep(1.0)
    else:
        log("TIMEOUT waiting for battle; last status:", st)
        s.detach(); return

    def fire(action, wait):
        q = sc.exports_sync.push_event(action, 0)
        time.sleep(wait)
        st = sc.exports_sync.status()
        log("FIRE %s -> executed=%s errors=%s lastErr=%s updates=%s ticks=%s" % (
            action, st["executed"], st["errors"], st["lastErr"], st["updates"], st["ticks"]))

    log("=== sequence start ===")
    fire("ATTACK", 1.0)
    fire("ATTACK", 1.0)         # 连击
    fire("DEFEND_DOWN", 1.5)    # 长按格挡
    fire("DEFEND_UP", 1.0)
    fire("DEFEND", 1.0)         # 点按=弹反
    fire("FEVER", 1.5)          # 奥义/必杀
    log("=== sequence done ===")
    st = sc.exports_sync.status()
    log("FINAL", {k: st[k] for k in ("ready", "updates", "ticks", "executed", "errors", "lastErr")})
    time.sleep(2)
    s.detach()
    log("detached")

main()
