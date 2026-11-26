import frida, time, json, sys, io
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
LOG = io.open(P('logs','save_probe.log'),'w',encoding='utf-8',buffering=1)
def L(*a):
    LOG.write('[%s] '%time.strftime('%H:%M:%S')+' '.join(str(x) for x in a)+'\n')
src = io.open(P('02_金币玉石体力轮回','tools','save_probe.js'),encoding='utf-8').read()
dev = frida.get_device_manager().add_remote_device('127.0.0.1:27099')
pid = dev.enumerate_processes()[0].pid
L('pid', pid)
s = dev.attach(pid); sc = s.create_script(src)
def on_msg(m, d):
    if m.get('type') == 'error':
        L('JSERR', m.get('description'))
    elif m.get('type') == 'send':
        p = m.get('payload') or {}
        L('JS', json.dumps(p, ensure_ascii=False)[:600])
sc.on('message', on_msg)
sc.load(); time.sleep(0.5)

L('save-ish classes:', json.dumps(sc.exports_sync.scan_save_classes(), ensure_ascii=False))
L('hooks:', json.dumps(sc.exports_sync.hooks(), ensure_ascii=False))
L('dump:', json.dumps(sc.exports_sync.dump([["Kengo","LocalStorage"],["Kengo","LocalDataSerializer"]]), ensure_ascii=False))

L('PROBE_START  (请在游戏里做一次会产生存档的动作：买/卖/进战斗/退出到大厅)')
t0 = time.time()
while time.time()-t0 < float(sys.argv[1] if len(sys.argv)>1 else 90):
    time.sleep(1)
L('PROBE_END')
s.detach()
