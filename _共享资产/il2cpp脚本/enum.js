(function () {
  var SO = "libil2cpp.so";
  var lw = null;
  try { var lp = Module.findExportByName("liblog.so", "__android_log_write");
    if (lp) lw = new NativeFunction(lp, "int", ["int","pointer","pointer"]); } catch(e){}
  var tag = Memory.allocUtf8String("InfGold");
  function log(s){ try{ if(lw) lw(4, tag, Memory.allocUtf8String("[InfGold] "+s)); }catch(e){} }
  function nf(k,r,a){ try{ var p=Module.findExportByName(SO,k); return p?new NativeFunction(p,r,a):null; }catch(e){ return null; } }
  var api = {
    domainGet: nf("il2cpp_domain_get","pointer",[]),
    attach: nf("il2cpp_thread_attach","pointer",["pointer"]),
    asms: nf("il2cpp_domain_get_assemblies","pointer",["pointer","pointer"]),
    asmImg: nf("il2cpp_assembly_get_image","pointer",["pointer"]),
    imgName: nf("il2cpp_image_get_name","pointer",["pointer"]),
    imgClassCount: nf("il2cpp_image_get_class_count","uint32",["pointer"]),
    imgClass: nf("il2cpp_image_get_class","pointer",["pointer","uint32"]),
    clsName: nf("il2cpp_class_get_name","pointer",["pointer"]),
    clsNs: nf("il2cpp_class_get_namespace","pointer",["pointer"]),
    clsFromName: nf("il2cpp_class_from_name","pointer",["pointer","pointer","pointer"]),
    methFromName: nf("il2cpp_class_get_method_from_name","pointer",["pointer","pointer","int"]),
    typeName: nf("il2cpp_type_get_name","pointer",["pointer"]),
    methName: nf("il2cpp_method_get_name","pointer",["pointer"]),
    methArgc: nf("il2cpp_method_get_param_count","uint32",["pointer"]),
    methRet: nf("il2cpp_method_get_return_type","pointer",["pointer"]),
    clsMeths: nf("il2cpp_class_get_methods","pointer",["pointer","pointer"])
  };
  for (var k in api) if (!api[k]) { log("MISSING "+k); return; }
  function rs(p){ try{ return (!p||p.isNull())?"":(Memory.readUtf8String(p)||""); }catch(e){ return ""; } }
  function tn(t){ try{ return rs(api.typeName(t))||"?"; }catch(e){ return "?"; } }

  function boot(){
    var b = Module.findBaseAddress(SO);
    if (!b) { setTimeout(boot, 500); return; }
    var d = api.domainGet();
    if (!d || d.isNull()) { setTimeout(boot, 1000); return; }
    try { api.attach(d); } catch(e){}
    setTimeout(function(){ try{ run(d); }catch(e){ log("run err "+e); } }, 6000);
  }

  function run(d){
    var sp = Memory.alloc(8); sp.writeUInt(0);
    var asms = api.asms(d, sp), c = sp.readUInt(), img = null;
    for (var i=0;i<c;i++){
      var a = asms.add(i*Process.pointerSize).readPointer();
      var im = api.asmImg(a);
      if (im && !im.isNull() && rs(api.imgName(im)) === "Assembly-CSharp.dll") { img = im; break; }
    }
    if (!img) { log("no image"); return; }
    log("=== image ok ===");

    // 1) Account 全量方法
    var acc = api.clsFromName(img, Memory.allocUtf8String("Kengo"), Memory.allocUtf8String("Account"));
    if (acc && !acc.isNull()) {
      var it = Memory.alloc(Process.pointerSize*2); it.writePointer(ptr(0));
      var n = 0;
      while (n < 800) {
        var mi = api.clsMeths(acc, it);
        if (!mi || mi.isNull()) break;
        n++;
        var nm = rs(api.methName(mi));
        log("A " + nm + " argc=" + api.methArgc(mi) + " ret=" + tn(api.methRet(mi)));
      }
      log("=== Account methods total=" + n + " ===");
    } else log("no Account");

    // 2) 扫描类名
    var re = /(Currency|Wallet|Shop|Store|Purchase|Product|Payment|Billing|Iap|Price|Consume|Spend|Cost)/i;
    var cnt = api.imgClassCount(img);
    log("=== class count=" + cnt + " ===");
    var shown = 0;
    for (var ci=0; ci<cnt && shown<120; ci++){
      var k = api.imgClass(ci) && null;
      k = api.imgClass(img, ci);
      if (!k || k.isNull()) continue;
      var cn = rs(api.clsName(k)), ns = rs(api.clsNs(k));
      if (!re.test(cn)) continue;
      shown++;
      log("C " + ns + "." + cn);
    }
    log("=== scan done shown=" + shown + " ===");
  }
  boot();
})();
