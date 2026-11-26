#!/system/bin/sh
echo "=== now=$(date +%H:%M:%S) ==="
echo "=== zygisk log lines ==="
logcat -d 2>/dev/null | grep -i zygisk | tail -20
echo "=== logcat 最旧一行 ==="
logcat -d -v time 2>/dev/null | head -1
echo "=== 游戏进程启动时间 ==="
pid=$(pidof com.dreamotion.ronin)
echo "pid=$pid"
if [ -n "$pid" ]; then
  awk '{print "starttime_ticks="$22}' /proc/$pid/stat
  echo "uptime_ticks:"; cut -d' ' -f1 /proc/uptime
  ps -o PID,STIME,NAME -p $pid 2>/dev/null
fi
echo "=== zygiskd ==="
ps -A -o PID,STIME,NAME 2>/dev/null | grep -i zygisk
echo "=== 模块目录 ==="
ls -la /data/adb/modules/ronin_native_pad/zygisk/
ls -la /data/adb/modules_update/ 2>/dev/null
