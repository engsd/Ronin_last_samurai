#!/system/bin/sh
echo "=== 输入设备 ==="
for d in /sys/class/input/event*; do
  n=$(basename "$d")
  nm=$(cat /sys/class/input/$n/device/name 2>/dev/null)
  echo "$n : $nm"
done
echo "=== 前台窗口 ==="
dumpsys window 2>/dev/null | grep mCurrentFocus
echo "=== RoninPad 日志 ==="
logcat -d 2>/dev/null | grep -i roninpad | tail -30
echo "=== 游戏 pid ==="
pidof com.dreamotion.ronin
