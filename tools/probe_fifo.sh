#!/system/bin/sh
P="/storage/emulated/0/Android/data/com.dreamotion.ronin/files"
echo "traffic: $P"
ls -ldZ "$P"
mkfifo "$P/t.fifo" && echo "FIFO-OK" && ls -lZ "$P/t.fifo"
echo x > "$P/t.txt" && echo "WRITE-OK"
ls -lZ "$P" | head -6
rm -f "$P/t.fifo" "$P/t.txt"
