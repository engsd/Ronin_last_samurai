import frida, time, json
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
LOG=open(P('logs','currency_lock_keep.log'),'w',encoding='utf-8',buffering=1)
def L(*a):
    LOG.write('[%s] '%time.strftime('%H:%M:%S')+' '.join(str(x) for x in a)+'\n')
src=open(P('02_金币玉石体力轮回','tools','currency_set.js'),encoding='utf-8').read()
dev=frida.get_device_manager().add_remote_device('127.0.0.1:27099')
pid=dev.enumerate_processes()[0].pid
s=dev.attach(pid); sc=s.create_script(src)
def on_msg(m,d):
    if m.get('type')=='error': L('JSERR',m.get('description'))
    elif m.get('type')=='send': L('JS',m.get('payload'))
sc.on('message', on_msg)
sc.load(); time.sleep(0.6)
L('lockAll ->', sc.exports_sync.lock_all(999999,88888,8888,8888))
time.sleep(1.5)
L('after lock:', json.dumps(sc.exports_sync.read(),ensure_ascii=False))
L('LOCK_KEEP_START')
last=None; t0=time.time(); hb=0
while time.time()-t0 < 3600:
    try:
        d=sc.exports_sync.read()
        key=(d.get('account'),d.get('gold'),d.get('gem'),d.get('resurrect'),d.get('stamina'))
        if key!=last:
            L('CHANGE', json.dumps(d,ensure_ascii=False)); last=key
        else:
            hb+=1
            if hb%60==0: L('heartbeat', json.dumps(d,ensure_ascii=False))
    except Exception as e:
        L('read err',e); break
    time.sleep(1)
L('LOCK_KEEP_END')
s.detach()
