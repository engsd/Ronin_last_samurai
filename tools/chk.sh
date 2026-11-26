#!/system/bin/sh
magisk --sqlite "SELECT * FROM settings;"
echo "--- denylist ---"
magisk --sqlite "SELECT * FROM denylist;"
