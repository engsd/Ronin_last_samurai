#!/usr/bin/env bash
set -e
NDK="${NDK:-C:/Users/eng/AppData/Local/Android/Sdk/ndk/30.0.16248370}"
CM="${CM:-C:/Users/eng/AppData/Local/Android/Sdk/cmake/4.1.2/bin}"
"$CM/cmake.exe" -G Ninja -S native -B native/build \
  -DCMAKE_TOOLCHAIN_FILE="$NDK/build/cmake/android.toolchain.cmake" \
  -DANDROID_ABI=arm64-v8a -DANDROID_PLATFORM=android-26 -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_MAKE_PROGRAM="$CM/ninja.exe" -DCMAKE_POLICY_VERSION_MINIMUM=3.5
"$CM/ninja.exe" -C native/build
mkdir -p module/zygisk build
cp native/build/libroninpad.so module/zygisk/arm64-v8a.so
"$NDK/toolchains/llvm/prebuilt/windows-x86_64/bin/llvm-strip.exe" --strip-unneeded module/zygisk/arm64-v8a.so || true
python - <<'PY'
import zipfile, os
base='module'; out='build/ronin-zygisk-v1.zip'
if os.path.exists(out): os.remove(out)
with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
    for root,dirs,files in os.walk(base):
        for f in files:
            p=os.path.join(root,f); z.write(p, os.path.relpath(p,base).replace(os.sep,'/'))
print('packed', out, os.path.getsize(out))
PY
