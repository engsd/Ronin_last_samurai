#!/system/bin/sh
pid=$(pidof com.dreamotion.ronin)
echo "pid=$pid  now=$(date +%H:%M:%S)"
if [ -z "$pid" ]; then exit 1; fi
base=$(grep "libil2cpp.so" /proc/$pid/maps | head -1 | cut -d'-' -f1)
echo "il2cpp_base=0x$base"
# guard: base + 0x42e0320 (il2cpp_thread_attach 的 pthread_key 全局, .bss)
off=$((0x$base + 0x42e0320))
val=$(dd if=/proc/$pid/mem bs=1 skip=$off count=8 2>/dev/null | od -An -tx8 | tr -d ' ')
echo "guard[@0x42e0320] = $val"
# 另一个可读标记: base + 0x3fde6e0
off2=$((0x$base + 0x3fde6e0))
val2=$(dd if=/proc/$pid/mem bs=1 skip=$off2 count=8 2>/dev/null | od -An -tx8 | tr -d ' ')
echo "guard[@0x3fde6e0] = $val2"
echo "--- 线程 ---"
for t in /proc/$pid/task/*; do cat $t/comm 2>/dev/null; done | sort | uniq -c | sort -rn | head -8
echo "--- 前台 ---"
dumpsys window 2>/dev/null | grep mCurrentFocus
