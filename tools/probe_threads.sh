#!/system/bin/sh
pid=$(pidof com.dreamotion.ronin)
echo "pid=$pid now=$(date +%H:%M:%S)"
for t in /proc/$pid/task/*; do
  tid=${t##*/}
  st=$(cut -d' ' -f3 $t/stat 2>/dev/null)
  wc=$(cat $t/wchan 2>/dev/null)
  nm=$(cat $t/comm 2>/dev/null)
  echo "$tid $st $nm $wc"
done | sort -n
