#!/system/bin/sh
pid=$(pidof com.dreamotion.ronin)
echo "pid=$pid"
if [ -z "$pid" ]; then exit 1; fi
echo "--- maps: module/memfd/zygisk ---"
grep -iE "ronin_native|/modules/|memfd" /proc/$pid/maps
echo "--- il2cpp ---"
grep -c "libil2cpp.so" /proc/$pid/maps
echo "--- thread comm ---"
for t in /proc/$pid/task/*; do cat $t/comm 2>/dev/null; done | sort | uniq -c | sort -rn | head -20
