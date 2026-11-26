#!/system/bin/sh
echo "=== A: 已知 ZygiskFrida 注入过的进程 (22745) 里有没有 /data/adb/modules 映射 ==="
grep -c "adb/modules" /proc/22745/maps 2>/dev/null
grep "adb/modules" /proc/22745/maps 2>/dev/null | head -5
echo "=== B: 游戏进程 20390 ==="
p=$(pidof com.dreamotion.ronin)
echo "pid=$p"
grep -c "adb/modules" /proc/$p/maps 2>/dev/null
echo "=== C: 该进程里有没有 zygisk/os 相关匿名映射 ==="
grep -ciE "zygisk" /proc/$p/maps 2>/dev/null
echo "=== D: SELinux 拒绝记录（ronin/magisk/modules） ==="
dmesg 2>/dev/null | grep -i "avc" | grep -iE "ronin|magisk|modules|zygisk" | tail -10
