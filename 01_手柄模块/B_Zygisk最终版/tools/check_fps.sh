#!/system/bin/sh
echo "=== 1) ZUI/系统 里跟刷新率/游戏相关的 settings ==="
for ns in system secure global; do
  settings list $ns 2>/dev/null | grep -iE "refresh|fps|game|high_rate|perf" | sed "s/^/[$ns] /"
done
echo
echo "=== 2) 显示模式 / 当前刷新率 ==="
dumpsys display 2>/dev/null | grep -iE "mActiveModeId|mActivePhysModeId|refreshRate|mModeId" | head -12
echo
echo "=== 3) 前台窗口 & 游戏 pid ==="
dumpsys window 2>/dev/null | grep mCurrentFocus
pidof com.dreamotion.ronin
echo
echo "=== 4) UnityFPSUnlocker 模块状态 ==="
ls -la /data/adb/modules/zygisk-UnityFPSUnlocker/ 2>/dev/null
echo "--- 它的配置/日志 ---"
find /data/adb/modules/zygisk-UnityFPSUnlocker /data/local/tmp -maxdepth 2 -iname "*TargetList*" -o -maxdepth 2 -iname "*unlocker*" 2>/dev/null | head -10
echo
echo "=== 5) ZUI 游戏模式/高刷应用列表 相关包 ==="
pm list packages 2>/dev/null | grep -iE "zui|lenovo|gamehelper|gamemode|onevision" | head -12
echo
echo "=== 6) 最近 UnityFPSUnlocker 日志 ==="
logcat -d 2>/dev/null | grep -i "UnityFPSUnlocker" | tail -8
