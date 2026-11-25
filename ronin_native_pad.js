/*
 * ronin_native_pad.js (v3)  《浪人：末代武士》原生手柄适配
 *
 * v3：
 *  - 左摇杆 = 自动防御 + 摇杆方向移动（fake delegate 注入 mDefenseMoveGetter）
 *  - RT 长按连点攻击（ATTACK_REPEAT_START/STOP，默认 100ms），X 单发
 *  - 属性卡片：摇杆左右移动光标；A 键确认（OnSelectAbility(index)）
 *    并尝试用 Wine.WineRadio.SetRadio(index) 显示高亮；弹窗打开时 dump UI 层级
 */
(function () {
  "use strict";
  var SO = "libil2cpp.so";

  function nf(k, r, a) { var p = Module.findExportByName(SO, k); return p ? new NativeFunction(p, r, a) : null; }
  function rs(p) { try { return (!p || p.isNull()) ? "" : (Memory.readUtf8String(p) || ""); } catch (e) { return ""; } }
  function mstr(s) { return Memory.allocUtf8String(s); }
  function il2cppStr(s) {
    try { if (!s || s.isNull()) return ""; var n = s.add(0x10).readInt(); if (n < 0 || n > 200) return "?"; return s.add(0x14).readUtf16String(n); } catch (e) { return "?"; }
  }

  var api = {
    domainGet: nf("il2cpp_domain_get", "pointer", []),
    attach: nf("il2cpp_thread_attach", "pointer", ["pointer"]),
    asms: nf("il2cpp_domain_get_assemblies", "pointer", ["pointer", "pointer"]),
    asmImg: nf("il2cpp_assembly_get_image", "pointer", ["pointer"]),
    imgName: nf("il2cpp_image_get_name", "pointer", ["pointer"]),
    clsFromName: nf("il2cpp_class_from_name", "pointer", ["pointer", "pointer", "pointer"]),
    clsInit: nf("il2cpp_class_init", "void", ["pointer"]),
    clsFields: nf("il2cpp_class_get_fields", "pointer", ["pointer", "pointer"]),
    fldName: nf("il2cpp_field_get_name", "pointer", ["pointer"]),
    fldOff: nf("il2cpp_field_get_offset", "int", ["pointer"]),
    fldType: nf("il2cpp_field_get_type", "pointer", ["pointer"]),
    classFromType: nf("il2cpp_class_from_il2cpp_type", "pointer", ["pointer"]),
    classGetType: nf("il2cpp_class_get_type", "pointer", ["pointer"]),
    typeGetObject: nf("il2cpp_type_get_object", "pointer", ["pointer"]),
    objectNew: nf("il2cpp_object_new", "pointer", ["pointer"]),
    gchandleNew: nf("il2cpp_gchandle_new", "uint32", ["pointer", "int"]),
    wbarrier: nf("il2cpp_gc_wbarrier_set_field", "void", ["pointer", "pointer", "pointer"]),
    methFromName: nf("il2cpp_class_get_method_from_name", "pointer", ["pointer", "pointer", "int"]),
    clsName: nf("il2cpp_class_get_name", "pointer", ["pointer"]),
    objClass: nf("il2cpp_object_get_class", "pointer", ["pointer"])
  };

  var STATE = {
    ready: false, handler: null, updates: 0, ticks: 0,
    executed: 0, errors: 0, lastErr: null, queue: 0,
    resolved: {}, base: null, rva: {}, mActionOffset: null, mAction: null,
    imgs: {},
    // 摇杆/防御
    stickX: 0, stickY: 0, stickActive: false,
    defStick: false, defKey: false, defActive: false,
    // delegate
    moveBuf: null, moveCode: null, ourDelegate: null, delegateInstalled: false,
    // 连点
    repeat: { active: false, interval: 100, last: 0 },
    // 属性弹窗
    popupTs: 0, cardCount: 0, cardIndex: 0, navDir: 0, lastSelect: -1,
    radioInst: null, radioFn: null, popupSeen: null, highlightOk: false,
    cardObjs: null, lastScale: 0,
    // 通用 UI 焦点层
    lastPlayerUpdate: 0, lastScan: 0, lmTicks: 0, topLayerName: "", lastHomeFind: 0,
    uiMode: false, uiButtons: null, uiIndex: 0, uiNavDir: 0,
    homeActive: false, homeUI: null,
    // 配置
    deadzone: 0.35, navThreshold: 0.6, invertY: true, moveScale: 1.0
  };

  var Q = [];
  var HANDLER = null;
  var POPUP = null;
  var MANAGER = null;
  var HOMEUI = null;
  var fn = {};
  var ACTION = {};
  var U = { ready: false };

  // ---------- 通用 ----------
  function allImages() {
    var d = api.domainGet(); try { api.attach(d); } catch (e) {}
    var sp = Memory.alloc(8); sp.writeUInt(0);
    var asms = api.asms(d, sp), c = sp.readUInt(), out = [];
    for (var i = 0; i < c; i++) {
      var a = asms.add(i * Process.pointerSize).readPointer();
      var im = api.asmImg(a);
      if (im && !im.isNull()) out.push(im);
    }
    return out;
  }
  function getImageByName(name) {
    if (STATE.imgs[name]) return STATE.imgs[name];
    var imgs = allImages();
    for (var i = 0; i < imgs.length; i++) {
      var n = rs(api.imgName(imgs[i])); STATE.imgs[n] = imgs[i];
      if (n === name) return imgs[i];
    }
    return null;
  }
  function getImage() { return getImageByName("Assembly-CSharp.dll"); }
  function getClassIn(img, ns, name) {
    if (!img) return null;
    var k = api.clsFromName(img, mstr(ns), mstr(name));
    if (!k || k.isNull()) return null;
    try { api.clsInit(k); } catch (e) {}
    return k;
  }
  function methodAddr(klass, name, argc) {
    try {
      var mi = api.methFromName(klass, mstr(name), argc);
      if (!mi || mi.isNull()) return null;
      var fp = mi.readPointer();
      return (fp && !fp.isNull()) ? fp : null;
    } catch (e) { return null; }
  }
  function fieldOf(klass, name) {
    try {
      var it = Memory.alloc(Process.pointerSize); it.writePointer(ptr(0));
      var f;
      while ((f = api.clsFields(klass, it)) && !f.isNull()) {
        if (rs(api.fldName(f)) === name) return f;
      }
    } catch (e) {}
    return null;
  }
  function rvaOf(a) { try { return a && STATE.base ? "0x" + a.sub(STATE.base).toString(16) : null; } catch (e) { return null; } }

  // ---------- Unity 层级工具 ----------
  function initUnity() {
    if (U.ready) return true;
    try {
      var core = getImageByName("UnityEngine.CoreModule.dll");
      if (!core) { STATE.lastErr = "no UnityEngine.CoreModule"; return false; }
      var C = getClassIn(core, "UnityEngine", "Component");
      var G = getClassIn(core, "UnityEngine", "GameObject");
      var T = getClassIn(core, "UnityEngine", "Transform");
      var O = getClassIn(core, "UnityEngine", "Object");
      U.go = methodAddr(C, "get_gameObject", 0);
      U.tr = methodAddr(C, "get_transform", 0);
      U.cc = methodAddr(T, "get_childCount", 0);
      U.ch = methodAddr(T, "GetChild", 1);
      U.nm = methodAddr(O, "get_name", 0);
      U.gc = methodAddr(G, "GetComponent", 1);
      if (!U.go || !U.tr || !U.cc || !U.ch || !U.nm || !U.gc) { STATE.lastErr = "unity methods missing"; return false; }
      U.fGo = new NativeFunction(U.go, "pointer", ["pointer"]);
      U.fTr = new NativeFunction(U.tr, "pointer", ["pointer"]);
      U.fCc = new NativeFunction(U.cc, "int", ["pointer"]);
      U.fCh = new NativeFunction(U.ch, "pointer", ["pointer", "int"]);
      U.fNm = new NativeFunction(U.nm, "pointer", ["pointer"]);
      U.fGc = new NativeFunction(U.gc, "pointer", ["pointer", "pointer"]);
      U.act = methodAddr(G, "get_activeInHierarchy", 0);
      U.fAct = U.act ? new NativeFunction(U.act, "int", ["pointer"]) : null;
      U.scale = methodAddr(T, "set_localScale", 1);
      U.fScale = U.scale ? new NativeFunction(U.scale, "void", ["pointer", "float", "float", "float"]) : null;
      var img = getImage();
      U.radioCls = getClassIn(img, "Wine", "WineRadio");
      U.buttonCls = getClassIn(img, "Wine", "WineButton");
      U.tRadio = U.radioCls ? api.typeGetObject(api.classGetType(U.radioCls)) : null;
      U.tButton = U.buttonCls ? api.typeGetObject(api.classGetType(U.buttonCls)) : null;
      U.click = U.buttonCls ? methodAddr(U.buttonCls, "ProcessClick", 0) : null;
      U.fClick = U.click ? new NativeFunction(U.click, "void", ["pointer"]) : null;
      var ext = getImageByName("Externals.dll");
      U.labelCls = ext ? getClassIn(ext, "", "UILabel") : null;
      U.tLabel = U.labelCls ? api.typeGetObject(api.classGetType(U.labelCls)) : null;
      U.textM = U.labelCls ? methodAddr(U.labelCls, "get_text", 0) : null;
      U.fText = U.textM ? new NativeFunction(U.textM, "pointer", ["pointer"]) : null;
      U.find = methodAddr(G, "Find", 1);
      U.fFind = U.find ? new NativeFunction(U.find, "pointer", ["pointer"]) : null;
      U.homeCls = getClassIn(getImage(), "Kengo", "HomeUI");
      U.tHome = U.homeCls ? api.typeGetObject(api.classGetType(U.homeCls)) : null;
      U.ready = true;
      return true;
    } catch (e) { STATE.lastErr = "initUnity: " + e; return false; }
  }
  function compOf(go, typeObj) {
    if (!typeObj || !go || go.isNull()) return null;
    try { var c = U.fGc(go, typeObj); return (c && !c.isNull()) ? c : null; } catch (e) { return null; }
  }
  function findRadio(tr, depth, budget) {
    if (!tr || tr.isNull() || depth > 7 || budget.n <= 0) return null;
    budget.n--;
    try {
      var go = U.fGo(tr);
      var r = compOf(go, U.tRadio);
      if (r) { budget.radio = r; return r; }
      var cc = U.fCc(tr);
      for (var i = 0; i < cc && budget.n > 0; i++) {
        var ch = U.fCh(tr, i);
        var got = findRadio(ch, depth + 1, budget);
        if (got) return got;
      }
    } catch (e) {}
    return null;
  }
  function collectCards(tr, depth, parent, out, budget) {
    if (!tr || tr.isNull() || depth > 7 || budget.n <= 0) return;
    budget.n--;
    try {
      var go = U.fGo(tr);
      var nm = U.fNm ? il2cppStr(U.fNm(go)) : "";
      var inH = U.fAct ? U.fAct(go) : 1;
      var wb = compOf(go, U.tButton);
      if (wb && inH === 1 && parent.indexOf("AbilitySelect(Clone)") === 0) out.push({ wb: wb, tr: tr });
      var cc = U.fCc(tr);
      for (var i = 0; i < cc && budget.n > 0; i++) collectCards(U.fCh(tr, i), depth + 1, nm, out, budget);
    } catch (e) {}
  }
  function applyCardScale() {
    if (!U.fScale || !STATE.cardObjs || !STATE.cardObjs.length) return;
    try {
      for (var i = 0; i < STATE.cardObjs.length; i++) {
        var s = (i === STATE.cardIndex) ? 1.12 : 1.0;
        U.fScale(STATE.cardObjs[i].tr, s, s, 1.0);
      }
      STATE.highlightOk = true; STATE.lastScale = Date.now();
    } catch (e) { STATE.highlightOk = false; STATE.lastErr = "scale: " + e; }
  }
  function confirmCard() {
    STATE.lastSelect = STATE.cardIndex;
    var ok = false;
    try {
      if (U.fClick && STATE.cardObjs && STATE.cardObjs[STATE.cardIndex] && STATE.cardObjs[STATE.cardIndex].wb) {
        U.fClick(STATE.cardObjs[STATE.cardIndex].wb); ok = true;
      }
    } catch (e) { STATE.lastErr = "click: " + e; }
    if (!ok && fn.select && POPUP && !POPUP.isNull()) {
      try { fn.select(POPUP, STATE.cardIndex); } catch (e) {}
    }
  }
  function collectButtons(tr, depth, parent, out, budget) {
    if (!tr || tr.isNull() || depth > 8 || budget.n <= 0) return;
    budget.n--;
    try {
      var go = U.fGo(tr);
      var nm = U.fNm ? il2cppStr(U.fNm(go)) : "";
      var inH = U.fAct ? U.fAct(go) : 1;
      var wb = compOf(go, U.tButton);
      if (wb && inH === 1 && nm !== "Modal") {
        var en = 1; try { en = wb.add(0x90).readU8(); } catch (e) {}
        if (en) out.push({ wb: wb, tr: tr, parent: parent, name: nm });
      }
      var cc = U.fCc(tr);
      for (var i = 0; i < cc && budget.n > 0; i++) collectButtons(U.fCh(tr, i), depth + 1, nm, out, budget);
    } catch (e) {}
  }
  function applyUiScale() {
    if (!U.fScale || !STATE.uiButtons || !STATE.uiButtons.length) return;
    try {
      for (var i = 0; i < STATE.uiButtons.length; i++) {
        var s = (i === STATE.uiIndex) ? 1.12 : 1.0;
        U.fScale(STATE.uiButtons[i].tr, s, s, 1.0);
      }
      STATE.highlightOk = true; STATE.lastScale = Date.now();
    } catch (e) { STATE.highlightOk = false; }
  }
  function confirmUi() {
    if (!STATE.uiButtons || !STATE.uiButtons[STATE.uiIndex]) return false;
    try { if (U.fClick) { U.fClick(STATE.uiButtons[STATE.uiIndex].wb); return true; } } catch (e) {}
    return false;
  }
  // 现场重扫当前顶层 UI（不跨帧缓存对象），返回可交互按钮
  function buildUiList() {
    try {
      if (!initUnity() || !MANAGER || !fn.topLayer) return [];
      var top = fn.topLayer(MANAGER);
      if (!top || top.isNull()) return [];
      var tr = U.fTr(top);
      var tk = api.objClass ? api.objClass(top) : null;
      var tcname = tk ? rs(api.clsName(tk)) : "";
      var isMain = (tcname === "LobbyUI" || tcname === "HomeUI");
      var all = [];
      collectButtons(tr, 0, "", all, { n: 1500 });
      STATE.battleBtn = null; STATE.battleBtnName = null;
      STATE.confirmBtn = null; STATE.confirmBtnName = null;
      if (U.fText && all.length) {
        for (var i = 0; i < all.length; i++) { try { all[i].label = findLabel(all[i].tr, 0, { n: 20 }); } catch (e) {} }
        for (var b = 0; b < all.length; b++) {
          var lab = all[b].label || "";
          if (!STATE.battleBtn && lab.indexOf("战斗") >= 0) { STATE.battleBtn = all[b].wb; STATE.battleBtnName = lab; }
          if (!STATE.confirmBtn && (lab.indexOf("确认") >= 0 || lab.indexOf("確定") >= 0 || lab.indexOf("确定") >= 0 || lab === "OK" || lab.indexOf("回归") >= 0 || lab.indexOf("返回") >= 0 || lab.indexOf("继续") >= 0 || lab.indexOf("关闭") >= 0)) {
            STATE.confirmBtn = all[b].wb; STATE.confirmBtnName = lab;
          }
        }
      }
      var groups = {}, best = null, bestN = 0;
      for (var j = 0; j < all.length; j++) { var p = all[j].parent; if (!groups[p]) groups[p] = []; groups[p].push(all[j]); }
      for (var g in groups) { if (groups[g].length > bestN) { best = groups[g]; bestN = groups[g].length; } }
      var focus = isMain ? all : ((best && bestN >= 2) ? best : all);
      STATE.uiButtons = focus;
      if (STATE.uiIndex >= focus.length) STATE.uiIndex = 0;
      return focus;
    } catch (e) { STATE.lastErr = "buildUiList: " + e; return []; }
  }
  function confirmSmart() {
    buildUiList();
    if (STATE.isPopup && STATE.confirmBtn && U.fClick) { try { U.fClick(STATE.confirmBtn); return true; } catch (e) {} }
    return confirmUi();
  }
  // 轻量：只判断模式/顶层/主界面，不碰 UI 对象（避免悬空指针）
  function scanUI() {
    try {
      if (!MANAGER || MANAGER.isNull() || !fn.topLayer || !initUnity()) { STATE.uiMode = false; return; }
      var top = fn.topLayer(MANAGER);
      var now = Date.now();
      if (!top || top.isNull()) { STATE.uiMode = false; STATE.topLayerName = ""; STATE.homeActive = false; return; }
      var klass = api.objClass ? api.objClass(top) : null;
      var cname = klass ? rs(api.clsName(klass)) : "";
      STATE.topLayerName = cname;
      if (cname === "HomeUI") { HOMEUI = top; STATE.homeActive = true; }
      else if (cname === "LobbyUI") {
        var hh = findHomeFromTabs(top);
        var ha = false;
        if (hh) { try { var hgo = U.fGo(hh); ha = U.fAct ? (U.fAct(hgo) === 1) : true; } catch (e) {} }
        if (hh) HOMEUI = hh;
        STATE.homeActive = ha;
      } else {
        STATE.homeActive = false;
      }
      if (popupOpen()) { STATE.uiMode = false; return; }
      var isPopup = cname.indexOf("Popup") >= 0;
      STATE.isPopup = isPopup;
      STATE.uiMode = (isPopup || (now - STATE.lastPlayerUpdate > 300));
    } catch (e) { STATE.lastErr = "scanUI: " + e; }
  }
  function findLabel(tr, depth, budget) {
    if (!tr || tr.isNull() || depth > 4 || budget.n <= 0 || !U.tLabel) return "";
    budget.n--;
    try {
      var go = U.fGo(tr);
      var lb = compOf(go, U.tLabel);
      if (lb) { try { return il2cppStr(U.fText(lb)); } catch (e) {} }
      var cc = U.fCc(tr);
      for (var i = 0; i < cc && budget.n > 0; i++) { var r = findLabel(U.fCh(tr, i), depth + 1, budget); if (r) return r; }
    } catch (e) {}
    return "";
  }
  function findHomeFromTabs(top) {
    try {
      if (ACTION.mTabsOff === null || ACTION.mTabsOff === undefined) return null;
      var list = top.add(ACTION.mTabsOff).readPointer();
      if (!list || list.isNull()) return null;
      var arr = list.add(0x10).readPointer();
      var size = list.add(0x18).readInt();
      if (!arr || arr.isNull() || size <= 0 || size > 128) return null;
      for (var i = 0; i < size; i++) {
        var el = arr.add(0x20 + i * Process.pointerSize).readPointer();
        if (!el || el.isNull()) continue;
        var c = api.objClass ? api.objClass(el) : null;
        var cn = c ? rs(api.clsName(c)) : "";
        if (cn === "HomeUI") return el;
      }
    } catch (e) {}
    return null;
  }
  function dumpNodes(tr, depth, out, budget) {
    if (!tr || tr.isNull() || depth > 6 || budget.n <= 0) return;
    budget.n--;
    try {
      var go = U.fGo(tr);
      var nm = il2cppStr(U.fNm(go));
      var radio = !!compOf(go, U.tRadio);
      var btn = !!compOf(go, U.tButton);
      if (radio || btn || depth <= 2) out.push({ d: depth, name: nm, radio: radio, button: btn });
      var cc = U.fCc(tr);
      for (var i = 0; i < cc && budget.n > 0; i++) dumpNodes(U.fCh(tr, i), depth + 1, out, budget);
    } catch (e) {}
  }

  // ---------- fake delegate ----------
  function buildMoveDelegate(img) {
    try {
      var pik = getClassIn(img, "Kengo", "PlayerInputHandler");
      if (!pik) return;
      var fld = fieldOf(pik, "mDefenseMoveGetter");
      if (!fld) { STATE.lastErr = "no mDefenseMoveGetter"; return; }
      var klass = api.classFromType(api.fldType(fld));
      if (!klass || klass.isNull()) { STATE.lastErr = "no delegate klass"; return; }
      try { api.clsInit(klass); } catch (e) {}

      STATE.moveBuf = Memory.alloc(32);
      STATE.moveBuf.writeU8(0);
      STATE.moveBuf.add(16).writeU32(0);

      var code = Memory.alloc(64);
      try { Memory.protect(code, 64, "rwx"); } catch (e) {}
      var ins = [
        0xF9400806, 0x910004C6, 0xF9000806, // counter++
        0xF9400005, 0xF9400406,             // x0=buf[0..8), x6=buf[8..12)
        0xAA0503E0, 0xAA0603E1, 0xD65F03C0  // mov x0,x5; mov x1,x6; ret
      ];
      for (var i = 0; i < ins.length; i++) code.add(i * 4).writeU32(ins[i]);
      STATE.moveCode = code;

      var obj = api.objectNew(klass);
      if (!obj || obj.isNull()) { STATE.lastErr = "object_new null"; return; }
      obj.add(0x18).writePointer(code);
      obj.add(0x28).writePointer(ptr(0));
      obj.add(0x40).writePointer(STATE.moveBuf); // target = buffer
      STATE.ourDelegate = obj;
      // 永久钉住该对象，避免被 GC 回收后指针悬空
      try { if (api.gchandleNew) STATE.delegateHandle = api.gchandleNew(obj, 1); } catch (e) {}
    } catch (e) { STATE.lastErr = "buildMoveDelegate: " + e; }
  }
  function installDelegate() {
    if (!STATE.ourDelegate || !HANDLER || HANDLER.isNull()) return;
    try {
      var fa = HANDLER.add(0x30);
      var cur = fa.readPointer();
      if (cur.equals(STATE.ourDelegate)) { STATE.delegateInstalled = true; return; }
      if (api.wbarrier) api.wbarrier(HANDLER, fa, STATE.ourDelegate); else fa.writePointer(STATE.ourDelegate);
      STATE.delegateInstalled = true;
    } catch (e) { STATE.lastErr = "installDelegate: " + e; }
  }
  function setMoveBuf(active, x, y) {
    if (!STATE.moveBuf) return;
    try {
      if (active) {
        STATE.moveBuf.writeU8(1);
        STATE.moveBuf.add(4).writeFloat(x);
        STATE.moveBuf.add(8).writeFloat(STATE.invertY ? -y : y);
      } else STATE.moveBuf.writeU8(0);
    } catch (e) {}
  }

  // ---------- resolve ----------
  function resolve() {
    var img = getImage();
    if (!img) throw new Error("no Assembly-CSharp image");
    STATE.base = Process.getModuleByName(SO).base;

    var pik = getClassIn(img, "Kengo", "PlayerInputHandler");
    if (!pik) throw new Error("no PlayerInputHandler");
    ACTION.update = methodAddr(pik, "Update", 1);
    ACTION.atkDown = methodAddr(pik, "OnAtkDown", 0);
    ACTION.atkUp = methodAddr(pik, "OnAtkUp", 0);
    ACTION.defDown = methodAddr(pik, "OnDefDown", 0);
    ACTION.defUp = methodAddr(pik, "OnDefUp", 0);
    ACTION.fever = methodAddr(pik, "OnFeverInput", 1);

    var ack = getClassIn(img, "Kengo", "ActionController");
    ACTION.heavy = ack ? methodAddr(ack, "StartHeavyAttack", 0) : null;
    ACTION.dash = ack ? methodAddr(ack, "StartDashAttack", 0) : null;

    if (ACTION.atkDown) fn.atkDown = new NativeFunction(ACTION.atkDown, "void", ["pointer"]);
    if (ACTION.atkUp) fn.atkUp = new NativeFunction(ACTION.atkUp, "void", ["pointer"]);
    if (ACTION.defDown) fn.defDown = new NativeFunction(ACTION.defDown, "void", ["pointer"]);
    if (ACTION.defUp) fn.defUp = new NativeFunction(ACTION.defUp, "void", ["pointer"]);
    if (ACTION.fever) fn.fever = new NativeFunction(ACTION.fever, "void", ["pointer", "int"]);
    if (ACTION.heavy) fn.heavy = new NativeFunction(ACTION.heavy, "void", ["pointer"]);
    if (ACTION.dash) fn.dash = new NativeFunction(ACTION.dash, "void", ["pointer"]);

    buildMoveDelegate(img);

    try {
      var pk = getClassIn(img, "Kengo", "AbilitySelectPopupUI");
      if (pk) {
        ACTION.popupUpdate = methodAddr(pk, "Update", 0);
        ACTION.onSelect = methodAddr(pk, "OnSelectAbility", 1);
        var cf = fieldOf(pk, "mCandidates");
        ACTION.candOff = cf ? api.fldOff(cf) : null;
        if (ACTION.onSelect) fn.select = new NativeFunction(ACTION.onSelect, "void", ["pointer", "int"]);
        if (ACTION.popupUpdate) {
          Interceptor.attach(ACTION.popupUpdate, {
            onEnter: function (a) { POPUP = a[0]; STATE.popupTs = Date.now(); onPopupFrame(); },
            onLeave: function () { drain(); }
          });
        }
      }
    } catch (e) { STATE.lastErr = "popup: " + e; }

    // ---- 全局 UI 管理器：每帧 tick + 顶层 UI ----
    try {
      var lmc = getClassIn(img, "LmgLib", "LUILayerManager");
      if (lmc) {
        ACTION.lmUpdate = methodAddr(lmc, "Update", 0);
        ACTION.lmTop = methodAddr(lmc, "get_TopLayer", 0);
        if (ACTION.lmTop) fn.topLayer = new NativeFunction(ACTION.lmTop, "pointer", ["pointer"]);
        if (ACTION.lmUpdate) {
          Interceptor.attach(ACTION.lmUpdate, {
            onEnter: function (a) { MANAGER = a[0]; STATE.lmTicks++; },
            onLeave: function () { drain(); scanUI(); }
          });
        }
      }
    } catch (e) { STATE.lastErr = "lm: " + e; }

    // ---- 主界面 HomeUI.StartBattle（X=战斗）----
    try {
      var hc = getClassIn(img, "Kengo", "HomeUI");
      if (hc) {
        ACTION.startBattle = methodAddr(hc, "StartBattle", 0);
        if (ACTION.startBattle) fn.startBattle = new NativeFunction(ACTION.startBattle, "void", ["pointer"]);
        ACTION.homeEnable = methodAddr(hc, "OnEnable", 0);
        ACTION.homeInit = methodAddr(hc, "Init", 0);
        if (ACTION.homeEnable) Interceptor.attach(ACTION.homeEnable, { onEnter: function (a) { HOMEUI = a[0]; } });
        if (ACTION.homeInit) Interceptor.attach(ACTION.homeInit, { onEnter: function (a) { HOMEUI = a[0]; } });
      }
      var lc = getClassIn(img, "Kengo", "LobbyUI");
      if (lc) { var mf = fieldOf(lc, "mTabs"); ACTION.mTabsOff = mf ? api.fldOff(mf) : null; }
      var fac = getClassIn(img, "Kengo", "FreeAbilityPopupUI");
      if (fac) {
        ACTION.abilityConfirm = methodAddr(fac, "AbilityConfirm", 0);
        if (ACTION.abilityConfirm) fn.abilityConfirm = new NativeFunction(ACTION.abilityConfirm, "void", ["pointer"]);
      }
    } catch (e) { STATE.lastErr = "home: " + e; }

    if (!ACTION.update) throw new Error("no PlayerInputHandler.Update");
    Interceptor.attach(ACTION.update, {
      onEnter: function (a) {
        HANDLER = a[0]; STATE.handler = HANDLER; STATE.updates++;
        STATE.lastPlayerUpdate = Date.now();
        installDelegate();
      },
      onLeave: function () { drain(); tickRepeat(); }
    });

    try {
      var cmk = getClassIn(img, "Kengo", "CharacterManager");
      var cmUpd = cmk ? methodAddr(cmk, "OnUpdate", 1) : null;
      if (cmUpd) {
        ACTION.cmUpdate = cmUpd;
        Interceptor.attach(cmUpd, { onEnter: function () { STATE.ticks++; }, onLeave: function () { drain(); } });
      }
    } catch (e) {}

    for (var m in ACTION) STATE.rva[m] = rvaOf(ACTION[m]);
    STATE.resolved = {};
    for (var k in fn) if (fn[k]) STATE.resolved[k] = true;
    STATE.ready = true;
  }

  // ---------- 弹窗 ----------
  function onPopupFrame() {
    if (!POPUP || POPUP.isNull()) return;
    if (STATE.popupSeen === POPUP.toString()) {
      readCandidates();
      if (STATE.cardObjs && STATE.cardObjs.length && U.fScale && (Date.now() - (STATE.lastScale || 0) > 500)) applyCardScale();
      return;
    }
    STATE.popupSeen = POPUP.toString();
    STATE.cardIndex = 0; STATE.navDir = 0;

    // 收集激活的卡片容器 + 准备缩放高亮
    try {
      if (initUnity()) {
        var tr = U.fTr(POPUP);
        var cards = [];
        collectCards(tr, 0, "", cards, { n: 500 });
        STATE.cardObjs = cards;
        if (cards.length > 0) STATE.cardCount = cards.length;
        try { send({ type: "popup_ui", count: STATE.cardCount, radio: false, cards: cards.length }); } catch (e) {}
      }
    } catch (e) { STATE.lastErr = "onPopupFrame: " + e; }

    readCandidates();
    STATE.cardIndex = 0;
    Q.push({ action: "HIGHLIGHT_CARD", value: 0, ts: Date.now() });
  }

  function readCandidates() {
    try {
      if (!POPUP || POPUP.isNull() || ACTION.candOff === null || ACTION.candOff === undefined) return;
      var arr = POPUP.add(ACTION.candOff).readPointer();
      if (arr && !arr.isNull()) {
        var n = arr.add(0x18).readInt();
        if (n > 0 && n !== STATE.cardCount) STATE.cardCount = n;
      }
    } catch (e) {}
  }
  function popupOpen() { return !!(POPUP && !POPUP.isNull() && (Date.now() - STATE.popupTs) < 500); }

  // ---------- 防御 / 连点 ----------
  function reconcileDefense() {
    if (!HANDLER || HANDLER.isNull()) return;
    var want = STATE.defStick || STATE.defKey;
    try {
      if (want && !STATE.defActive) { if (fn.defDown) fn.defDown(HANDLER); STATE.defActive = true; }
      else if (!want && STATE.defActive) { if (fn.defUp) fn.defUp(HANDLER); STATE.defActive = false; }
    } catch (e) { STATE.errors++; STATE.lastErr = "reconcile: " + e; }
  }
  function tickRepeat() {
    if (!STATE.repeat.active) return;
    if (popupOpen()) return;
    if (STATE.uiMode) return;
    if (!HANDLER || HANDLER.isNull()) return;
    var now = Date.now();
    if (now - STATE.repeat.last >= STATE.repeat.interval) {
      STATE.repeat.last = now;
      try { if (fn.atkDown) fn.atkDown(HANDLER); if (fn.atkUp) fn.atkUp(HANDLER); STATE.executed++; }
      catch (e) { STATE.errors++; STATE.lastErr = "repeat: " + e; }
    }
  }

  function drain() {
    if (!STATE.ready) return;
    STATE.queue = Q.length;
    while (Q.length) {
      var it = Q.shift();
      try {
        if (it.ts && (Date.now() - it.ts) > 1500) continue;
        exec(it.action, it.value);
        STATE.executed++;
      } catch (e) { STATE.errors++; STATE.lastErr = it.action + ": " + e; }
    }
    STATE.queue = 0;
  }

  function hasHandler() { return HANDLER && !HANDLER.isNull(); }
  function exec(action, value) {
    switch (action) {
      case "ATTACK":
        if (STATE.homeActive && HOMEUI && !HOMEUI.isNull() && fn.startBattle) { try { fn.startBattle(HOMEUI); } catch (e) {} break; }
        if (STATE.uiMode) {
          buildUiList();
          if (STATE.battleBtn && U.fClick) { try { U.fClick(STATE.battleBtn); } catch (e) {} }
          break;
        }
        if (!hasHandler()) break;
        if (fn.atkDown) fn.atkDown(HANDLER); if (fn.atkUp) fn.atkUp(HANDLER); break;
      case "ATTACK_DOWN": if (STATE.uiMode || !hasHandler()) break; if (fn.atkDown) fn.atkDown(HANDLER); break;
      case "ATTACK_UP": if (STATE.uiMode || !hasHandler()) break; if (fn.atkUp) fn.atkUp(HANDLER); break;
      case "ATTACK_REPEAT_START":
        if (STATE.uiMode || !hasHandler()) break;
        STATE.repeat.active = true;
        STATE.repeat.interval = (value && value > 0) ? value : 100;
        STATE.repeat.last = 0;
        break;
      case "ATTACK_REPEAT_STOP": STATE.repeat.active = false; break;
      case "DEFEND_DOWN":
        if (popupOpen()) { confirmCard(); break; }
        if (STATE.uiMode) { confirmSmart(); break; }
        if (!hasHandler()) break;
        STATE.defKey = true; reconcileDefense(); break;
      case "DEFEND_UP": if (STATE.uiMode) break; STATE.defKey = false; reconcileDefense(); break;
      case "DEFEND":
        if (popupOpen()) { confirmCard(); break; }
        if (STATE.uiMode) { confirmSmart(); break; }
        if (!hasHandler()) break;
        STATE.defKey = true; reconcileDefense(); STATE.defKey = false; reconcileDefense(); break;
      case "FEVER": if (!hasHandler()) break; if (fn.fever) fn.fever(HANDLER, 1); break;
      case "SKILL_1": { if (!hasHandler()) break; var a1 = getMAction(); if (!a1) throw new Error("mAction unresolved"); if (fn.heavy) fn.heavy(a1); break; }
      case "SKILL_2": { if (!hasHandler()) break; var a2 = getMAction(); if (!a2) throw new Error("mAction unresolved"); if (fn.dash) fn.dash(a2); break; }
      case "RECONCILE": reconcileDefense(); break;
      case "HIGHLIGHT_CARD": STATE.cardIndex = value | 0; applyCardScale(); break;
      case "UI_NAV":
        buildUiList();
        if (STATE.uiButtons && STATE.uiButtons.length) {
          var nn = STATE.uiButtons.length;
          if (value < 0) STATE.uiIndex = (STATE.uiIndex - 1 + nn) % nn; else STATE.uiIndex = (STATE.uiIndex + 1) % nn;
          applyUiScale();
        }
        break;
      case "SELECT_CARD": if (fn.select && POPUP && !POPUP.isNull()) { STATE.lastSelect = value | 0; fn.select(POPUP, value | 0); } break;
      default: throw new Error("unknown action " + action);
    }
  }

  function objClassOf(p) { try { if (!p || p.isNull()) return null; var k = p.readPointer(); return rs(api.clsName(k)); } catch (e) { return "<err>"; } }
  function getMAction() {
    if (!HANDLER || HANDLER.isNull()) return null;
    if (STATE.mActionOffset === null) {
      try { var pk = getClassIn(getImage(), "Kengo", "PlayerInputHandler"); var f = fieldOf(pk, "mAction"); STATE.mActionOffset = f ? api.fldOff(f) : null; } catch (e) {}
    }
    var off = STATE.mActionOffset;
    if (off === null || off === undefined) return null;
    var v = null;
    try { v = HANDLER.add(off).readPointer(); } catch (e) { return null; }
    if (v && !v.isNull() && objClassOf(v) === "ActionController") { STATE.mAction = v; return v; }
    return null;
  }

  // ---------- 摇杆 ----------
  function pushStick(x, y) {
    STATE.stickX = x; STATE.stickY = y;
    var mag = Math.sqrt(x * x + y * y);

    if (popupOpen()) {
      if (STATE.defStick) { STATE.defStick = false; Q.push({ action: "RECONCILE", ts: Date.now() }); }
      STATE.stickActive = false;
      setMoveBuf(false, 0, 0);
      var dir = 0;
      if (x <= -STATE.navThreshold) dir = -1;
      else if (x >= STATE.navThreshold) dir = 1;
      if (dir !== STATE.navDir) {
        STATE.navDir = dir;
        if (dir !== 0 && STATE.cardCount > 0) {
          STATE.cardIndex = (STATE.cardIndex + (dir < 0 ? -1 : 1) + STATE.cardCount) % STATE.cardCount;
          Q.push({ action: "HIGHLIGHT_CARD", value: STATE.cardIndex, ts: Date.now() });
          try { send({ type: "card", index: STATE.cardIndex, count: STATE.cardCount }); } catch (e) {}
        }
      }
      STATE.queue = Q.length;
      return { mode: "nav", dir: dir, index: STATE.cardIndex, count: STATE.cardCount };
    }

    if (STATE.uiMode) {
      if (STATE.defStick) { STATE.defStick = false; Q.push({ action: "RECONCILE", ts: Date.now() }); }
      STATE.stickActive = false;
      setMoveBuf(false, 0, 0);
      var ud = 0;
      if (x <= -STATE.navThreshold) ud = -1;
      else if (x >= STATE.navThreshold) ud = 1;
      else if (y <= -STATE.navThreshold) ud = -2;
      else if (y >= STATE.navThreshold) ud = 2;
      if (ud !== STATE.uiNavDir) {
        STATE.uiNavDir = ud;
        if (ud !== 0) Q.push({ action: "UI_NAV", value: (ud < 0 ? -1 : 1), ts: Date.now() });
      }
      STATE.queue = Q.length;
      return { mode: "ui", index: STATE.uiIndex, count: STATE.uiButtons ? STATE.uiButtons.length : 0 };
    }
    STATE.uiNavDir = 0;

    STATE.navDir = 0;
    var active = mag > STATE.deadzone;
    if (active) {
      if (!STATE.defStick) { STATE.defStick = true; Q.push({ action: "RECONCILE", ts: Date.now() }); }
      STATE.stickActive = true;
      setMoveBuf(true, x * STATE.moveScale, y * STATE.moveScale);
    } else {
      if (STATE.defStick) { STATE.defStick = false; Q.push({ action: "RECONCILE", ts: Date.now() }); }
      STATE.stickActive = false;
      setMoveBuf(false, 0, 0);
    }
    STATE.queue = Q.length;
    return { mode: "move", active: active };
  }

  function boot() {
    if (!Module.findBaseAddress(SO)) { setTimeout(boot, 300); return; }
    try { resolve(); }
    catch (e) { STATE.lastErr = "resolve: " + e; setTimeout(boot, 1000); }
  }
  boot();

  rpc.exports = {
    dispose: function () {
      try { if (HANDLER && !HANDLER.isNull()) HANDLER.add(0x30).writePointer(ptr(0)); } catch (e) {}
    },
    status: function () {
      var calls = 0;
      try { if (STATE.moveBuf) calls = STATE.moveBuf.add(16).readU32(); } catch (e) {}
      return {
        ready: STATE.ready, base: STATE.base ? STATE.base.toString() : null,
        handler: STATE.handler ? STATE.handler.toString() : null,
        updates: STATE.updates, ticks: STATE.ticks,
        executed: STATE.executed, errors: STATE.errors, lastErr: STATE.lastErr, queue: STATE.queue,
        resolved: STATE.resolved, rva: STATE.rva,
        stickX: STATE.stickX, stickY: STATE.stickY, stickActive: STATE.stickActive,
        defStick: STATE.defStick, defKey: STATE.defKey, defActive: STATE.defActive,
        delegateInstalled: STATE.delegateInstalled, delegateCalls: calls,
        repeat: STATE.repeat.active,
        popupOpen: popupOpen(), cardCount: STATE.cardCount, cardIndex: STATE.cardIndex,
        hasRadio: !!STATE.radioInst, highlightOk: STATE.highlightOk, lastSelect: STATE.lastSelect,
        cards: STATE.cardObjs ? STATE.cardObjs.length : 0,
        uiMode: STATE.uiMode, uiCount: STATE.uiButtons ? STATE.uiButtons.length : 0, uiIndex: STATE.uiIndex,
        homeActive: STATE.homeActive, topLayer: STATE.topLayerName, lmTicks: STATE.lmTicks,
        battleBtnName: STATE.battleBtnName || null, confirmBtnName: STATE.confirmBtnName || null
      };
    },
    pushEvent: function (action, value) { Q.push({ action: action, value: value, ts: Date.now() }); STATE.queue = Q.length; return Q.length; },
    stick: function (x, y) { return pushStick(x, y); },
    setConfig: function (o) {
      try {
        if (o) {
          if (o.deadzone !== undefined) STATE.deadzone = o.deadzone;
          if (o.nav_threshold !== undefined) STATE.navThreshold = o.nav_threshold;
          if (o.invert_y !== undefined) STATE.invertY = !!o.invert_y;
          if (o.move_scale !== undefined) STATE.moveScale = o.move_scale;
        }
      } catch (e) {}
      return { deadzone: STATE.deadzone, navThreshold: STATE.navThreshold, invertY: STATE.invertY, moveScale: STATE.moveScale };
    }
  };
})();
