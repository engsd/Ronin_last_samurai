import frida, time, json
LOG=open('logs/currency_lock_watch.log','w',encoding='utf-8',buffering=1)
def L(*a):
    LOG.write('[%s] '%time.strftime('%H:%M:%S')+' '.join(str(x) for x in a)+'\n')
src=open('tools/currency_set.js',encoding='utf-8').read()
dev=frida.get_device_manager().add_remote_device('127.0.0.1:27099')
pid=dev.enumerate_processes()[0].pid
s=dev.attach(pid); sc=s.create_script(src)
sc.on('message', lambda m,d: L('JSERR',m.get('description')) if m.get('type')=='error' else None)
sc.load(); time.sleep(0.6)
L('lockAll ->', sc.exports_sync.lock_all(999999,88888,8888,8888))
time.sleep(1.5)
L('after lock:', json.dumps(sc.exports_sync.read(),ensure_ascii=False))
L('LOCK_WATCH_START')
last=None
for i in range(240):
    try:
        d=sc.exports_sync.read()
        key=(d.get('account'),d.get('gold'),d.get('gem'),d.get('resurrect'),d.get('stamina'))
        if key!=last:
            L('CHANGE', json.dumps(d,ensure_ascii=False)); last=key
        elif i%15==0:
            L('read', json.dumps(d,ensure_ascii=False))
    except Exception as e:
        L('read err',e); break
    time.sleep(1)
L('LOCK_WATCH_END')
s.detach()
