// 诊断：AbilitySelectPopupUI 打开时 dump 层级，找 WineRadio/WineButton/UIButton
(function () {
  var SO = "libil2cpp.so";
  function nf(k, r, a) { var p = Module.findExportByName(SO, k); return p ? new NativeFunction(p, r, a) : null; }
  function rs(p) { try { return (!p || p.isNull()) ? "" : (Memory.readUtf8String(p) || ""); } catch (e) { return ""; } }
  function mstr(s) { return Memory.allocUtf8String(s); }
  function istr(s) { try { if (!s || s.isNull()) return ""; var n = s.add(0x10).readInt(); if (n < 0 || n > 200) return "?"; return s.add(0x14).readUtf16String(n); } catch (e) { return "?"; } }
  var api = {
    domainGet: nf("il2cpp_domain_get", "pointer", []), attach: nf("il2cpp_thread_attach", "pointer", ["pointer"]),
    asms: nf("il2cpp_domain_get_assemblies", "pointer", ["pointer", "pointer"]), asmImg: nf("il2cpp_assembly_get_image", "pointer", ["pointer"]),
    imgName: nf("il2cpp_image_get_name", "pointer", ["pointer"]), clsFromName: nf("il2cpp_class_from_name", "pointer", ["pointer", "pointer", "pointer"]),
    clsInit: nf("il2cpp_class_init", "void", ["pointer"]), clsFields: nf("il2cpp_class_get_fields", "pointer", ["pointer", "pointer"]),
    fldName: nf("il2cpp_field_get_name", "pointer", ["pointer"]), fldOff: nf("il2cpp_field_get_offset", "int", ["pointer"]),
    methFromName: nf("il2cpp_class_get_method_from_name", "pointer", ["pointer", "pointer", "int"]),
    classGetType: nf("il2cpp_class_get_type", "pointer", ["pointer"]), typeGetObject: nf("il2cpp_type_get_object", "pointer", ["pointer"])
  };
  var IMGS = {};
  function allImages() { var d = api.domainGet(); try { api.attach(d); } catch (e) {} var sp = Memory.alloc(8); sp.writeUInt(0); var asms = api.asms(d, sp), c = sp.readUInt(), out = []; for (var i = 0; i < c; i++) { var a = asms.add(i * Process.pointerSize).readPointer(); var im = api.asmImg(a); if (im && !im.isNull()) { var n = rs(api.imgName(im)); IMGS[n] = im; out.push(im); } } return out; }
  function img(name) { if (IMGS[name]) return IMGS[name]; allImages(); return IMGS[name]; }
  function cls(p, ns, name) { if (!p) return null; var k = api.clsFromName(p, mstr(ns), mstr(name)); if (!k || k.isNull()) return null; try { api.clsInit(k); } catch (e) {} return k; }
  function ma(k, name, argc) { try { var mi = api.methFromName(k, mstr(name), argc); if (!mi || mi.isNull()) return null; var fp = mi.readPointer(); return (fp && !fp.isNull()) ? fp : null; } catch (e) { return null; } }
  function fo(k, name) { try { var it = Memory.alloc(Process.pointerSize); it.writePointer(ptr(0)); var f; while ((f = api.clsFields(k, it)) && !f.isNull()) { if (rs(api.fldName(f)) === name) return f; } } catch (e) {} return null; }

  var imgCS = img("Assembly-CSharp.dll");
  var popupCls = cls(imgCS, "Kengo", "AbilitySelectPopupUI");
  var updAddr = popupCls ? ma(popupCls, "Update", 0) : null;
  var candF = popupCls ? fo(popupCls, "mCandidates") : null;
  var candOff = candF ? api.fldOff(candF) : null;

  var core = img("UnityEngine.CoreModule.dll");
  var C = cls(core, "UnityEngine", "Component"), G = cls(core, "UnityEngine", "GameObject"), T = cls(core, "UnityEngine", "Transform"), O = cls(core, "UnityEngine", "Object");
  var fGo = ma(C, "get_gameObject", 0), fTr = ma(C, "get_transform", 0), fCc = ma(T, "get_childCount", 0), fCh = ma(T, "GetChild", 1), fNm = ma(O, "get_name", 0), fGc = ma(G, "GetComponent", 1);
  var radioCls = cls(imgCS, "Wine", "WineRadio"), buttonCls = cls(imgCS, "Wine", "WineButton"), uiBtnCls = cls(imgCS, "", "UIButton");
  var tRadio = radioCls ? api.typeGetObject(api.classGetType(radioCls)) : null;
  var tButton = buttonCls ? api.typeGetObject(api.classGetType(buttonCls)) : null;
  var tUiBtn = uiBtnCls ? api.typeGetObject(api.classGetType(uiBtnCls)) : null;

  var ok = { upd: !!updAddr, cand: !!candF, go: !!fGo, tr: !!fTr, cc: !!fCc, ch: !!fCh, nm: !!fNm, gc: !!fGc, radio: !!radioCls, button: !!buttonCls, uibtn: !!uiBtnCls, core: !!core };

  var NF = {};
  try { if (fGo) NF.go = new NativeFunction(fGo, "pointer", ["pointer"]); } catch (e) {}
  try { if (fTr) NF.tr = new NativeFunction(fTr, "pointer", ["pointer"]); } catch (e) {}
  try { if (fCc) NF.cc = new NativeFunction(fCc, "int", ["pointer"]); } catch (e) {}
  try { if (fCh) NF.ch = new NativeFunction(fCh, "pointer", ["pointer", "int"]); } catch (e) {}
  try { if (fNm) NF.nm = new NativeFunction(fNm, "pointer", ["pointer"]); } catch (e) {}
  try { if (fGc) NF.gc = new NativeFunction(fGc, "pointer", ["pointer", "pointer"]); } catch (e) {}

  var POPUP = null, SEEN = null, NODES = [];
  function comp(go, t) { if (!t || !go || go.isNull() || !NF.gc) return null; try { var c = NF.gc(go, t); return (c && !c.isNull()) ? c : null; } catch (e) { return null; } }
  function walk(tr, d, b) {
    if (!tr || tr.isNull() || d > 7 || b.n <= 0) return; b.n--;
    try {
      var go = NF.go(tr); var nm = istr(NF.nm(go));
      NODES.push({ d: d, name: nm, radio: !!comp(go, tRadio), button: !!comp(go, tButton), uibtn: !!comp(go, tUiBtn) });
      var cc = NF.cc(tr);
      for (var i = 0; i < cc && b.n > 0; i++) walk(NF.ch(tr, i), d + 1, b);
    } catch (e) {}
  }

  if (updAddr) {
    Interceptor.attach(updAddr, {
      onEnter: function (a) {
        POPUP = a[0];
        if (SEEN !== POPUP.toString()) {
          SEEN = POPUP.toString(); NODES = [];
          if (NF.tr && NF.go) { try { walk(NF.tr(POPUP), 0, { n: 400 }); } catch (e) {} }
        }
      }
    });
  }

  rpc.exports = {
    report: function () {
      var cnt = 0;
      try { if (POPUP && candOff !== null) { var arr = POPUP.add(candOff).readPointer(); if (arr && !arr.isNull()) cnt = arr.add(0x18).readInt(); } } catch (e) {}
      return { ok: ok, popup: POPUP ? POPUP.toString() : null, count: cnt, nodes: NODES.slice(0, 150) };
    }
  };
})();
