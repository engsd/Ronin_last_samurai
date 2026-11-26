#!/system/bin/sh
echo "=== 开机阶段 magisk/zygiskd 日志 ==="
logcat -d 2>/dev/null | grep -iE "magisk|zygiskd" | head -40
echo "=== 任何含 ronin_native 的日志 ==="
logcat -d 2>/dev/null | grep -i "ronin_native" | head
echo "=== 02:13 前后 ActivityManager 启动游戏 ==="
logcat -d 2>/dev/null | grep -E "02:13:2[0-9]" | grep -i "dreamotion" | head -5
echo "=== 模块 so 头部校验 ==="
od -A d -t x1 -N 20 /data/adb/modules/ronin_native_pad/zygisk/arm64-v8a.so
md5sum /data/adb/modules/ronin_native_pad/zygisk/arm64-v8a.so
