import frida, time, json, io, sys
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
LOG = io.open(P('logs','persist_probe.log'),'w',encoding='utf-8',buffering=1)
def L(*a):
    LOG.write('[%s] '%time.strftime('%H:%M:%S')+' '.join(str(x) for x in a)+'\n')
src = io.open(P('02_金币玉石体力轮回','tools','persist_probe.js'),encoding='utf-8').read()
dev = frida.get_device_manager().add_remote_device('127.0.0.1:27099')
s = dev.attach(dev.enumerate_processes()[0].pid); sc = s.create_script(src)
def on_msg(m, d):
    if m.get('type')=='error': L('JSERR', m.get('description'))
    elif m.get('type')=='send': L('EV', json.dumps(m.get('payload'), ensure_ascii=False)[:400])
sc.on('message', on_msg)
sc.load(); time.sleep(0.4)
L('hooks:', json.dumps(sc.exports_sync.hooks(), ensure_ascii=False))
L('cryptInts:', sc.exports_sync.crypt_ints())
L('PROBE_START — 请在游戏里依次做：①用玉石买一件 250 宝石的金币商品（失败也行）②进出一次战斗 ③回到大厅')
dur = float(sys.argv[1]) if len(sys.argv)>1 else 120
t0=time.time(); last=None
while time.time()-t0 < dur:
    try:
        t = sc.exports_sync.tick()
        k = (t.get('acc'), t.get('gold'), t.get('gem'))
        if k != last:
            L('STATE', json.dumps(t, ensure_ascii=False)); last = k
    except Exception as ex:
        L('tick_err', ex)
    time.sleep(0.25)
L('PROBE_END')
s.detach()
