(function () {
  var SO = "libil2cpp.so";
  var TAG = "GoldDump";
  var lw = null;
  try {
    var lp = Module.findExportByName("liblog.so", "__android_log_write");
    if (lp) lw = new NativeFunction(lp, "int", ["int", "pointer", "pointer"]);
  } catch (e) {}
  var tBuf = Memory.allocUtf8String(TAG);
  function log(s) { try { if (lw) lw(4, tBuf, Memory.allocUtf8String(String(s))); } catch (e) {} }

  var TARGETS = ["Kengo.Account", "Kengo.CryptInt", "Kengo.AccountManager",
                 "Kengo.UserData", "Kengo.PlayerData", "Kengo.SaveData"];

  var api = null;
  function nf(n, r, a) {
    try { var p = Module.findExportByName(SO, n); return p ? new NativeFunction(p, r, a) : null; } catch (e) { return null; }
  }
  function rstr(p) {
    try { return (!p || p.isNull()) ? "" : (Memory.readUtf8String(p) || ""); } catch (e) { return ""; }
  }
  function tname(t) {
    try {
      if (!t || t.isNull()) return "?";
      var n = api.typeGetName(t); var s = rstr(n);
      if (n && !n.isNull()) { try { api.free(n); } catch (e) {} }
      return s || "?";
    } catch (e) { return "?"; }
  }

  function boot() {
    if (!Module.findBaseAddress(SO)) { setTimeout(boot, 500); return; }
    api = {
      domainGet: nf("il2cpp_domain_get", "pointer", []),
      threadAttach: nf("il2cpp_thread_attach", "pointer", ["pointer"]),
      getAssemblies: nf("il2cpp_domain_get_assemblies", "pointer", ["pointer", "pointer"]),
      assemblyGetImage: nf("il2cpp_assembly_get_image", "pointer", ["pointer"]),
      imageGetName: nf("il2cpp_image_get_name", "pointer", ["pointer"]),
      imageClassCount: nf("il2cpp_image_get_class_count", "uint64", ["pointer"]),
      imageGetClass: nf("il2cpp_image_get_class", "pointer", ["pointer", "uint64"]),
      classGetName: nf("il2cpp_class_get_name", "pointer", ["pointer"]),
      classGetNs: nf("il2cpp_class_get_namespace", "pointer", ["pointer"]),
      classGetFields: nf("il2cpp_class_get_fields", "pointer", ["pointer", "pointer"]),
      classGetMethods: nf("il2cpp_class_get_methods", "pointer", ["pointer", "pointer"]),
      classGetParent: nf("il2cpp_class_get_parent", "pointer", ["pointer"]),
      fieldGetName: nf("il2cpp_field_get_name", "pointer", ["pointer"]),
      fieldGetOffset: nf("il2cpp_field_get_offset", "int64", ["pointer"]),
      fieldGetFlags: nf("il2cpp_field_get_flags", "uint32", ["pointer"]),
      fieldGetType: nf("il2cpp_field_get_type", "pointer", ["pointer"]),
      typeGetName: nf("il2cpp_type_get_name", "pointer", ["pointer"]),
      methodGetName: nf("il2cpp_method_get_name", "pointer", ["pointer"]),
      methodGetParamCount: nf("il2cpp_method_get_param_count", "uint32", ["pointer"]),
      methodGetParam: nf("il2cpp_method_get_param", "pointer", ["pointer", "uint32"]),
      methodGetRetType: nf("il2cpp_method_get_return_type", "pointer", ["pointer"]),
      free: nf("il2cpp_free", "void", ["pointer"])
    };
    setTimeout(run, 3000);
  }

  function run() {
    try {
      var d = api.domainGet();
      if (!d || d.isNull()) { setTimeout(run, 1000); return; }
      try { api.threadAttach(d); } catch (e) {}
      var sp = Memory.alloc(8); sp.writeUInt(0);
      var asms = api.getAssemblies(d, sp);
      var cnt = sp.readUInt();
      var found = 0;
      for (var i = 0; i < cnt; i++) {
        try {
          var asm = asms.add(i * Process.pointerSize).readPointer();
          var img = api.assemblyGetImage(asm);
          if (!img || img.isNull()) continue;
          var cc = api.imageClassCount(img).toNumber();
          for (var c = 0; c < cc; c++) {
            var k = null;
            try { k = api.imageGetClass(img, c); } catch (e) { continue; }
            if (!k || k.isNull()) continue;
            var cn = rstr(api.classGetName(k));
            var ns = rstr(api.classGetNs(k));
            var full = (ns ? ns + "." : "") + cn;
            if (TARGETS.indexOf(full) < 0) continue;
            found++;
            log("######## CLASS " + full + " ########");
            try {
              var par = api.classGetParent(k);
              if (par && !par.isNull()) log("  parent = " + rstr(api.classGetName(par)));
            } catch (e) {}

            var fi = Memory.alloc(8); fi.writePointer(NULL);
            while (true) {
              var f = null;
              try { f = api.classGetFields(k, fi); } catch (e) { break; }
              if (!f || f.isNull()) break;
              try {
                log("  FIELD " + rstr(api.fieldGetName(f)) +
                    " | off=" + api.fieldGetOffset(f).toNumber() +
                    " | " + tname(api.fieldGetType(f)) +
                    " | " + ((api.fieldGetFlags(f) & 0x10) ? "static" : "inst"));
              } catch (e) {}
            }

            var mi = Memory.alloc(8); mi.writePointer(NULL);
            while (true) {
              var m = null;
              try { m = api.classGetMethods(k, mi); } catch (e) { break; }
              if (!m || m.isNull()) break;
              try {
                var pc = api.methodGetParamCount(m);
                var ps = [];
                for (var j = 0; j < pc; j++) ps.push(tname(api.methodGetParam(m, j)));
                var ptr = "?";
                try { ptr = m.readPointer().toString(); } catch (e) {}
                log("  METHOD " + rstr(api.methodGetName(m)) + "(" + ps.join(",") + ") -> " +
                    tname(api.methodGetRetType(m)) + " @" + ptr);
              } catch (e) {}
            }
          }
        } catch (e) {}
      }
      log("=== DUMP DONE found=" + found + " ===");
    } catch (e) { log("run err " + e); }
  }

  boot();
})();