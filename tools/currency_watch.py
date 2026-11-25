import frida, time, json
LOG = open('logs/currency_watch.log','w',encoding='utf-8',buffering=1)
def L(*a):
    m='[%s] '%time.strftime('%H:%M:%S')+' '.join(str(x) for x in a)
    LOG.write(m+'\n')
src=open('tools/currency_set.js',encoding='utf-8').read()
dev=frida.get_device_manager().add_remote_device('127.0.0.1:27099')
pid=dev.enumerate_processes()[0].pid
s=dev.attach(pid); sc=s.create_script(src)
sc.on('message', lambda m,d: L('JSERR',m.get('description')) if m.get('type')=='error' else None)
sc.load(); time.sleep(0.6)
L('setAll ->', sc.exports_sync.set_all(999999,88888,8888,8888))
time.sleep(1.6)
L('after set:', json.dumps(sc.exports_sync.get(),ensure_ascii=False))
L('scan:', json.dumps(sc.exports_sync.scan(),ensure_ascii=False))
L('fake:', json.dumps(sc.exports_sync.fake(),ensure_ascii=False))
L('WATCH_START')
for i in range(150):
    try: L('read', json.dumps(sc.exports_sync.read(),ensure_ascii=False))
    except Exception as e: L('read err',e); break
    time.sleep(2)
L('WATCH_END')
s.detach()
