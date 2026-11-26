// Dump all il2cpp image classes (full names) to help locate combat controller.
(function () {
  var SO = "libil2cpp.so";
  function nf(k, r, a) { var p = Module.findExportByName(SO, k); return p ? new NativeFunction(p, r, a) : null; }
  var api = {
    domainGet: nf("il2cpp_domain_get", "pointer", []),
    attach: nf("il2cpp_thread_attach", "pointer", ["pointer"]),
    asms: nf("il2cpp_domain_get_assemblies", "pointer", ["pointer", "pointer"]),
    asmImg: nf("il2cpp_assembly_get_image", "pointer", ["pointer"]),
    imgName: nf("il2cpp_image_get_name", "pointer", ["pointer"]),
    imgClassCount: nf("il2cpp_image_get_class_count", "uint32", ["pointer"]),
    imgClass: nf("il2cpp_image_get_class", "pointer", ["pointer", "uint32"]),
    clsName: nf("il2cpp_class_get_name", "pointer", ["pointer"]),
    clsNs: nf("il2cpp_class_get_namespace", "pointer", ["pointer"])
  };
  function rs(p) { try { return (!p || p.isNull()) ? "" : (Memory.readUtf8String(p) || ""); } catch (e) { return ""; } }

  function run() {
    var d = api.domainGet(); if (!d || d.isNull()) return "NO_DOMAIN";
    try { api.attach(d); } catch (e) {}
    var sp = Memory.alloc(8); sp.writeUInt(0);
    var asms = api.asms(d, sp), c = sp.readUInt();
    var lines = [];
    var stats = [];
    for (var i = 0; i < c; i++) {
      var a = asms.add(i * Process.pointerSize).readPointer();
      var im = api.asmImg(a); if (!im || im.isNull()) continue;
      var inm = rs(api.imgName(im));
      var cc = api.imgClassCount(im);
      stats.push(inm + ":" + cc);
      for (var ci = 0; ci < cc; ci++) {
        var k = api.imgClass(im, ci); if (!k || k.isNull()) continue;
        var cn = rs(api.clsName(k));
        var ns = rs(api.clsNs(k));
        if (!cn) continue;
        lines.push(inm + "\t" + (ns ? ns + "." : "") + cn);
      }
    }
    return "IMAGES\t" + stats.join(",") + "\n" + lines.join("\n");
  }

  rpc.exports = { run: run };
})();
