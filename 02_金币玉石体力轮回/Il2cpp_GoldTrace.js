(function () {
  var SO = "libil2cpp.so";
  var BIG = 999999999;
  var MAX_ADD = 80;
  var MAX_GET = 40;
  var nAdd = 0, nUniq = 0;
  var seen = {};

  var api = null;
  function nf(k, r, a) {
    try { var p = Module.findExportByName(SO, k); return p ? new NativeFunction(p, r, a) : null; } catch (e) { return null; }
  }
  function rstr(p) {
    try { return (!p || p.isNull()) ? "" : (Memory.readUtf8String(p) || ""); } catch (e) { return ""; }
  }
  function tname(t) {
    try { if (!t || t.isNull()) return "?"; return rstr(api.typeGetName(t)) || "?"; } catch (e) { return "?"; }
  }
  function caller(ctx) {
    try {
      var bt = Thread.backtrace(ctx, Backtracer.FUZZY);
      for (var i = 1; i < Math.min(bt.length, 5); i++) {
        var m = Process.findModuleByAddress(bt[i]);
        if (m) return m.name + "+0x" + bt[i].sub(m.base).toString(16);
      }
    } catch (e) {}
    return "?";
  }

  function init() {
    api = {
      domainGet: nf("il2cpp_domain_get", "pointer", []),
      threadAttach: nf("il2cpp_thread_attach", "pointer", ["pointer"]),
      getAssemblies: nf("il2cpp_domain_get_assemblies", "pointer", ["pointer", "pointer"]),
      assemblyGetImage: nf("il2cpp_assembly_get_image", "pointer", ["pointer"]),
      imageGetName: nf("il2cpp_image_get_name", "pointer", ["pointer"]),
      classFromName: nf("il2cpp_class_from_name", "pointer", ["pointer", "pointer", "pointer"]),
      methodFromName: nf("il2cpp_class_get_method_from_name", "pointer", ["pointer", "pointer", "int"]),
      typeGetName: nf("il2cpp_type_get_name", "pointer", ["pointer"]),
      fieldOffset: nf("il2cpp_field_get_offset", "int", ["pointer"]),
      classGetFields: nf("il2cpp_class_get_fields", "pointer", ["pointer", "pointer"]),
      fieldGetName: nf("il2cpp_field_get_name", "pointer", ["pointer"]),
      fieldGetType: nf("il2cpp_field_get_type", "pointer", ["pointer"]),
      classGetMethods: nf("il2cpp_class_get_methods", "pointer", ["pointer", "pointer"]),
      methodGetName: nf("il2cpp_method_get_name", "pointer", ["pointer"]),
      methodGetParamCount: nf("il2cpp_method_get_param_count", "uint32", ["pointer"]),
      methodGetRetType: nf("il2cpp_method_get_return_type", "pointer", ["pointer"])
    };
    for (var k in api) {
      if (!api[k]) { console.log("[InfGold] missing export: " + k); return false; }
    }
    return true;
  }

  function findImage(d, name) {
    try {
      var sp = Memory.alloc(8); sp.writeUInt(0);
      var asms = api.getAssemblies(d, sp);
      var c = sp.readUInt();
      for (var i = 0; i < c; i++) {
        var asm = asms.add(i * Process.pointerSize).readPointer();
        var img = api.assemblyGetImage(asm);
        if (img && !img.isNull() && rstr(api.imageGetName(img)) === name) return img;
      }
    } catch (e) { console.log("[InfGold] findImage err " + e); }
    return null;
  }

  function mptr(k, name, argc) {
    try {
      var mi = api.methodFromName(k, Memory.allocUtf8String(name), argc);
      if (!mi || mi.isNull()) return null;
      var fp = mi.readPointer();
      return (fp && !fp.isNull()) ? fp : null;
    } catch (e) { return null; }
  }

  function dumpFields(k, label) {
    try {
      var it = Memory.alloc(Process.pointerSize * 2);
      it.writePointer(ptr(0));
      var n = 0;
      while (n < 80) {
        var f = api.classGetFields(k, it);
        if (!f || f.isNull()) break;
        n++;
        console.log("[F] " + label + "." + rstr(api.fieldGetName(f)) + " @" + api.fieldOffset(f) + " : " + tname(api.fieldGetType(f)));
      }
    } catch (e) { console.log("[InfGold] dumpFields err " + e); }
  }

  function dumpMoney(k, label) {
    try {
      var it = Memory.alloc(Process.pointerSize * 2);
      it.writePointer(ptr(0));
      var n = 0;
      var re = /(gold|gem|cost|price|pay|buy|purchase|consume|spend|enough|canbuy|crypt|total)/i;
      while (n < 500) {
        var mi = api.classGetMethods(k, it);
        if (!mi || mi.isNull()) break;
        n++;
        var nm = rstr(api.methodGetName(mi));
        if (!re.test(nm)) continue;
        console.log("[M] " + label + "." + nm + " argc=" + api.methodGetParamCount(mi) + " ret=" + tname(api.methodGetRetType(mi)));
      }
    } catch (e) { console.log("[InfGold] dumpMoney err " + e); }
  }

  var hooked = 0;

  function install(d) {
    var img = findImage(d, "Assembly-CSharp.dll");
    if (!img) { console.log("[InfGold] Assembly-CSharp 未找到"); return; }
    console.log("[InfGold] image ok");

    var acc = api.classFromName(img, Memory.allocUtf8String("Kengo"), Memory.allocUtf8String("Account"));
    var ci = api.classFromName(img, Memory.allocUtf8String("Kengo"), Memory.allocUtf8String("CryptInt"));

    if (acc && !acc.isNull()) {
      dumpFields(acc, "Account");
      dumpMoney(acc, "Account");

      var gp = mptr(acc, "get_TotalGold", 0);
      if (gp) {
        try {
          Interceptor.replace(gp, new NativeCallback(function (s) { return BIG; }, "int", ["pointer"]));
          hooked++; console.log("[InfGold] REPLACED get_TotalGold -> " + BIG);
        } catch (e) { console.log("[InfGold] gold err " + e); }
      }
      var mp = mptr(acc, "get_TotalGem", 0);
      if (mp) {
        try {
          Interceptor.replace(mp, new NativeCallback(function (s) { return BIG; }, "int", ["pointer"]));
          hooked++; console.log("[InfGold] REPLACED get_TotalGem -> " + BIG);
        } catch (e) { console.log("[InfGold] gem err " + e); }
      }
    } else console.log("[InfGold] Kengo.Account 未找到");

    if (ci && !ci.isNull()) {
      dumpFields(ci, "CryptInt");

      var g = mptr(ci, "Get", 1);
      if (g) {
        Interceptor.attach(g, {
          onEnter: function (a) { try { this.c = caller(this.context); } catch (e) { this.c = "?"; } },
          onLeave: function (r) {
            try {
              if (seen[this.c] || nUniq >= MAX_GET) return;
              seen[this.c] = 1; nUniq++;
              console.log("[GET] " + r.toInt32() + " <- " + this.c);
            } catch (e) {}
          }
        });
        hooked++; console.log("[InfGold] HOOK CryptInt.Get (uniq trace)");
      } else console.log("[InfGold] CryptInt.Get 缺失");

      var ad = mptr(ci, "Add", 2);
      if (ad) {
        Interceptor.attach(ad, {
          onEnter: function (a) {
            try {
              if (nAdd >= MAX_ADD) return;
              nAdd++;
              var v = a[2].toInt32();
              console.log("[ADD] val=" + v + " <- " + caller(this.context));
              if (v < 0) a[2] = ptr(0);
            } catch (e) {}
          }
        });
        hooked++; console.log("[InfGold] HOOK CryptInt.Add (block negative)");
      } else console.log("[InfGold] CryptInt.Add 缺失");

      var st = mptr(ci, "Set", 2);
      if (st) {
        Interceptor.attach(st, {
          onEnter: function (a) {
            try {
              var v = a[2].toInt32();
              if (v < BIG) { a[2] = ptr(BIG); }
            } catch (e) {}
          }
        });
        hooked++; console.log("[InfGold] HOOK CryptInt.Set (raise)");
      }
    } else console.log("[InfGold] Kengo.CryptInt 未找到");

    console.log("[InfGold] === READY hooked=" + hooked + " ===");
  }

  function waitDomain(i) {
    var d = null;
    try { d = api.domainGet(); } catch (e) {}
    if (!d || d.isNull()) {
      if (i > 60) { console.log("[InfGold] domain timeout"); return; }
      setTimeout(waitDomain, 1000, i + 1);
      return;
    }
    try { api.threadAttach(d); } catch (e) {}
    setTimeout(function () { try { install(d); } catch (e) { console.log("[InfGold] install err " + e); } }, 3000);
  }

  function boot() {
    try {
      if (!Module.findBaseAddress(SO)) { setTimeout(boot, 500); return; }
      if (!init()) return;
      console.log("[InfGold] il2cpp ready pid=" + Process.id);
      setTimeout(waitDomain, 4000, 0);
    } catch (e) { console.log("[InfGold] boot err " + e); }
  }

  boot();
})();