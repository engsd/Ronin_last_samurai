(function () {
  var TAG = "GoldGemProbe";
  var lw = null;
  try {
    var p = Module.findExportByName("liblog.so", "__android_log_write");
    if (p) lw = new NativeFunction(p, "int", ["int", "pointer", "pointer"]);
  } catch (e) {}
  function alog(s) {
    try {
      if (lw) {
        lw(4, Memory.allocUtf8String(TAG), Memory.allocUtf8String(String(s)));
      }
    } catch (e) {}
  }
  alog("=== probe start pid=" + Process.id + " ===");
  try {
    var b = Module.findBaseAddress("libil2cpp.so");
    alog("il2cpp base=" + b);
    var dg = Module.findExportByName("libil2cpp.so", "il2cpp_domain_get");
    alog("il2cpp_domain_get=" + dg);
  } catch (e) { alog("mod err: " + e); }
  try {
    var f = new File("/data/data/com.dreamotion.ronin/files/probe.txt", "a");
    f.write("file write ok\n"); f.flush(); f.close();
    alog("file write ok");
  } catch (e) { alog("file err: " + e); }
  alog("=== probe end ===");
})();