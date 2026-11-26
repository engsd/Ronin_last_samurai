#!/system/bin/sh
echo "=== input devices ==="
for d in /sys/class/input/event*; do
  n=$(basename "$d")
  nm=$(cat /sys/class/input/$n/device/name 2>/dev/null)
  echo "$n : $nm"
done
echo "=== roninpad log ==="
logcat -d 2>/dev/null | grep -i "roninpad" | head -40
echo "=== ronin pad 相关进程 ==="
pidof com.dreamotion.ronin
echo "=== zygisk 相关 log 计数 ==="
logcat -d 2>/dev/null | grep -ic zygisk
