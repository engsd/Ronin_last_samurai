#!/system/bin/sh
# 等 GAMESIR 手柄出现，最多 120s
i=0
while [ $i -lt 40 ]; do
  found=""
  for d in /sys/class/input/event*; do
    n=$(basename "$d")
    nm=$(cat /sys/class/input/$n/device/name 2>/dev/null)
    case "$nm" in
      *GAMESIR*|*GameSir*|*Xbox*|*DualSense*|*8BitDo*)
        echo "FOUND $n : $nm"
        found=1
        break
        ;;
    esac
  done
  if [ -n "$found" ]; then
    echo "pad ready after $((i*3))s"
    exit 0
  fi
  i=$((i+1))
  sleep 3
done
echo "TIMEOUT: no gamepad in 120s"
exit 1
