// Inspect arbitrary classes: fields(offset,type), methods(return,params,rva)
(function () {
  var SO = "libil2cpp.so";
  var mod = Process.getModuleByName(SO), base = mod.base;
  function nf(k, r, a) { var p = Module.findExportByName(SO, k); return p ? new NativeFunction(p, r, a) : null; }
  var api = {
    domainGet: nf("il2cpp_domain_get", "pointer", []),
    attach: nf("il2cpp_thread_attach", "pointer", ["pointer"]),
    asms: nf("il2cpp_domain_get_assemblies", "pointer", ["pointer", "pointer"]),
    asmImg: nf("il2cpp_assembly_get_image", "pointer", ["pointer"]),
    imgName: nf("il2cpp_image_get_name", "pointer", ["pointer"]),
    clsFromName: nf("il2cpp_class_from_name", "pointer", ["pointer", "pointer", "pointer"]),
    clsInit: nf("il2cpp_class_init", "void", ["pointer"]),
    clsName: nf("il2cpp_class_get_name", "pointer", ["pointer"]),
    clsNs: nf("il2cpp_class_get_namespace", "pointer", ["pointer"]),
    clsParent: nf("il2cpp_class_get_parent", "pointer", ["pointer"]),
    clsFields: nf("il2cpp_class_get_fields", "pointer", ["pointer", "pointer"]),
    fldName: nf("il2cpp_field_get_name", "pointer", ["pointer"]),
    fldOff: nf("il2cpp_field_get_offset", "int", ["pointer"]),
    fldType: nf("il2cpp_field_get_type", "pointer", ["pointer"]),
    clsMeths: nf("il2cpp_class_get_methods", "pointer", ["pointer", "pointer"]),
    methName: nf("il2cpp_method_get_name", "pointer", ["pointer"]),
    methArgc: nf("il2cpp_method_get_param_count", "uint32", ["pointer"]),
    methParam: nf("il2cpp_method_get_param", "pointer", ["pointer", "uint32"]),
    methRet: nf("il2cpp_method_get_return_type", "pointer", ["pointer"]),
    typeName: nf("il2cpp_type_get_name", "pointer", ["pointer"])
  };
  function rs(p) { try { return (!p || p.isNull()) ? "" : (Memory.readUtf8String(p) || ""); } catch (e) { return ""; } }
  function tn(t) { try { return rs(api.typeName(t)) || "?"; } catch (e) { return "?"; } }

  function run(listJson) {
    var names = JSON.parse(listJson);
    var d = api.domainGet(); try { api.attach(d); } catch (e) {}
    var sp = Memory.alloc(8); sp.writeUInt(0);
    var asms = api.asms(d, sp), c = sp.readUInt(), img = null;
    for (var i = 0; i < c; i++) {
      var a = asms.add(i * Process.pointerSize).readPointer();
      var im = api.asmImg(a);
      if (im && !im.isNull() && rs(api.imgName(im)) === "Assembly-CSharp.dll") { img = im; break; }
    }
    if (!img) return "no image";
    var out = [];
    for (var t = 0; t < names.length; t++) {
      var full = names[t], idx = full.lastIndexOf("."), ns = idx >= 0 ? full.slice(0, idx) : "", nm = idx >= 0 ? full.slice(idx + 1) : full;
      var k = api.clsFromName(img, Memory.allocUtf8String(ns), Memory.allocUtf8String(nm));
      if (!k || k.isNull()) { out.push("### " + full + " NOT FOUND"); continue; }
      try { api.clsInit(k); } catch (e) {}
      var par = api.clsParent(k), pn = (par && !par.isNull()) ? (rs(api.clsNs(par)) + "." + rs(api.clsName(par))) : "-";
      out.push("### " + full + "  parent=" + pn);
      var fi = Memory.alloc(Process.pointerSize); fi.writePointer(ptr(0));
      var f;
      while ((f = api.clsFields(k, fi)) && !f.isNull()) {
        out.push("  F " + rs(api.fldName(f)) + " @" + api.fldOff(f) + " : " + tn(api.fldType(f)));
      }
      var mi = Memory.alloc(Process.pointerSize); mi.writePointer(ptr(0));
      var m, n = 0;
      while ((m = api.clsMeths(k, mi)) && !m.isNull() && n < 400) {
        n++;
        var addr = m.readPointer();
        var inlib = (addr && !addr.isNull()) && addr.compare(base) >= 0 && addr.compare(base.add(mod.size)) < 0;
        var rva = (addr && !addr.isNull()) ? "0x" + addr.sub(base).toString(16) : "null";
        var argc = api.methArgc(m), ps = [];
        for (var pi = 0; pi < argc; pi++) ps.push(tn(api.methParam(m, pi)));
        out.push("  M " + tn(api.methRet(m)) + " " + rs(api.methName(m)) + "(" + ps.join(",") + ") rva=" + rva + (inlib ? "" : " OUT"));
      }
      out.push("  -- methods: " + n);
    }
    return out.join("\n");
  }
  rpc.exports = { run: run };
})();
