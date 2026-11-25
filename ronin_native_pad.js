/*
 * ronin_native_pad.js (v2)  《浪人：末代武士》原生手柄适配
 *
 * v2 新增：
 *  1) 左摇杆移动 = 自动按住防御 + 按摇杆方向移动
 *     - ActionInst_Defense.UpdateMove 直接 blr 调用 PlayerInputHandler.mDefenseMoveGetter(+0x30)
 *     - 我方注入一个 fake delegate：method_ptr -> 自编 arm64 trampoline，target -> 向量缓冲
 *       trampoline 返回 Nullable<LVector2>：hasValue 在 x0 低字节，x 在 x0 高 32 位，y 在 x1
 *     - 摇杆一动即 OnDefDown（进入防御），回死区即 OnDefUp
 *  2) 属性卡片选择：钩 AbilitySelectPopupUI.Update 抓实例，摇杆左右 -> OnSelectAbility(index)
 *
 * 线程模型：事件入队，只在主线程钩子（PlayerInputHandler.Update / CharacterManager.OnUpdate /
 *           AbilitySelectPopupUI.Update）的 onLeave 消费。
 */
(function () {
  "use strict";
  var SO = "libil2cpp.so";

  function nf(k, r, a) { var p = Module.findExportByName(SO, k); return p ? new NativeFunction(p, r, a) : null; }
  function rs(p) { try { return (!p || p.isNull()) ? "" : (Memory.readUtf8String(p) || ""); } catch (e) { return ""; } }
  function mstr(s) { return Memory.allocUtf8String(s); }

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
    objectNew: nf("il2cpp_object_new", "pointer", ["pointer"]),
    wbarrier: nf("il2cpp_gc_wbarrier_set_field", "void", ["pointer", "pointer", "pointer"]),
    methFromName: nf("il2cpp_class_get_method_from_name", "pointer", ["pointer", "pointer", "int"]),
    clsName: nf("il2cpp_class_get_name", "pointer", ["pointer"])
  };

  var STATE = {
    ready: false, handler: null, updates: 0, ticks: 0,
    executed: 0, errors: 0, lastErr: null, queue: 0,
    resolved: {}, base: null, rva: {}, mActionOffset: null, mAction: null,
    // 摇杆
    stickX: 0, stickY: 0, stickActive: false,
    defStick: false, defKey: false, defActive: false,
    // 假 delegate
    moveBuf: null, moveCode: null, ourDelegate: null, delegateKlass: null, delegateInstalled: false,
    // 属性弹窗
    popupTs: 0, cardCount: 0, navDir: 0, lastSelect: -1,
    // 配置
    deadzone: 0.35, navThreshold: 0.6, invertY: true, moveScale: 1.0
  };

  var Q = [];
  var HANDLER = null;
  var POPUP = null;
  var fn = {};
  var ACTION = {};

  // ---------- 通用解析 ----------
  function getImage() {
    var d = api.domainGet();
    try { api.attach(d); } catch (e) {}
    var sp = Memory.alloc(8); sp.writeUInt(0);
    var asms = api.asms(d, sp), c = sp.readUInt();
    for (var i = 0; i < c; i++) {
      var a = asms.add(i * Process.pointerSize).readPointer();
      var im = api.asmImg(a);
      if (im && !im.isNull() && rs(api.imgName(im)) === "Assembly-CSharp.dll") return im;
    }
    return null;
  }
  function getClass(img, ns, name) {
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
  function rvaOf(addr) {
    try { return addr && STATE.base ? "0x" + addr.sub(STATE.base).toString(16) : null; } catch (e) { return null; }
  }

  // ---------- 假 delegate（注入 mDefenseMoveGetter）----------
  // 缓冲布局(32B)：+0 hasValue(u8) +4 x(f32) +8 y(f32) +16 counter(u64)
  function buildMoveDelegate(img) {
    try {
      var pik = getClass(img, "Kengo", "PlayerInputHandler");
      if (!pik) return;
      var fld = fieldOf(pik, "mDefenseMoveGetter");
      if (!fld) { STATE.lastErr = "no mDefenseMoveGetter field"; return; }
      var ftype = api.fldType(fld);
      var klass = api.classFromType(ftype);
      if (!klass || klass.isNull()) { STATE.lastErr = "no delegate klass"; return; }
      STATE.delegateKlass = klass;
      try { api.clsInit(klass); } catch (e) {}

      STATE.moveBuf = Memory.alloc(32);
      STATE.moveBuf.writeU8(0);
      STATE.moveBuf.add(4).writeFloat(0);
      STATE.moveBuf.add(8).writeFloat(0);
      STATE.moveBuf.add(16).writeU64(0);

      // arm64 trampoline: x0 入参 = delegate.target = moveBuf
      var code = Memory.alloc(64);
      try { Memory.protect(code, 64, "rwx"); } catch (e) {}
      var ins = [
        0xF9400806, // ldr x6, [x0, #16]
        0x910004C6, // add x6, x6, #1
        0xF9000806, // str x6, [x0, #16]
        0xF9400005, // ldr x5, [x0]        (hasValue + x)
        0xF9400406, // ldr x6, [x0, #8]    (y)
        0xAA0503E0, // mov x0, x5
        0xAA0603E1, // mov x1, x6
        0xD65F03C0  // ret
      ];
      for (var i = 0; i < ins.length; i++) code.add(i * 4).writeU32(ins[i]);
      STATE.moveCode = code;

      var obj = api.objectNew(klass);
      if (!obj || obj.isNull()) { STATE.lastErr = "object_new returned null"; return; }
      obj.add(0x18).writePointer(code);  // method_ptr
      obj.add(0x28).writePointer(ptr(0)); // method
      obj.add(0x40).writePointer(STATE.moveBuf); // target = buffer
      STATE.ourDelegate = obj;
    } catch (e) { STATE.lastErr = "buildMoveDelegate: " + e; }
  }

  function installDelegate() {
    if (!STATE.ourDelegate || !HANDLER || HANDLER.isNull()) return;
    try {
      var fieldAddr = HANDLER.add(0x30);
      var cur = fieldAddr.readPointer();
      if (cur.equals(STATE.ourDelegate)) { STATE.delegateInstalled = true; return; }
      if (api.wbarrier) api.wbarrier(HANDLER, fieldAddr, STATE.ourDelegate);
      else fieldAddr.writePointer(STATE.ourDelegate);
      STATE.delegateInstalled = true;
    } catch (e) { STATE.lastErr = "installDelegate: " + e; }
  }

  function setMoveBuf(active, x, y) {
    if (!STATE.moveBuf) return;
    try {
      if (active) {
        STATE.moveBuf.writeU8(1);
        STATE.moveBuf.add(4).writeFloat(x);                        // LVector2.x = 右
        STATE.moveBuf.add(8).writeFloat(STATE.invertY ? -y : y);    // LVector2.y = 上(evdev 上为负)
      } else {
        STATE.moveBuf.writeU8(0);
      }
    } catch (e) {}
  }

  // ---------- 解析入口 ----------
  function resolve() {
    var img = getImage();
    if (!img) throw new Error("no Assembly-CSharp image");
    STATE.base = Process.getModuleByName(SO).base;

    var pik = getClass(img, "Kengo", "PlayerInputHandler");
    if (!pik) throw new Error("no Kengo.PlayerInputHandler");

    ACTION.update = methodAddr(pik, "Update", 1);
    ACTION.atkDown = methodAddr(pik, "OnAtkDown", 0);
    ACTION.atkUp = methodAddr(pik, "OnAtkUp", 0);
    ACTION.defDown = methodAddr(pik, "OnDefDown", 0);
    ACTION.defUp = methodAddr(pik, "OnDefUp", 0);
    ACTION.fever = methodAddr(pik, "OnFeverInput", 1);
    ACTION.issue = methodAddr(pik, "IssueAttack", 0);

    var ack = getClass(img, "Kengo", "ActionController");
    ACTION.heavy = ack ? methodAddr(ack, "StartHeavyAttack", 0) : null;
    ACTION.dash = ack ? methodAddr(ack, "StartDashAttack", 0) : null;

    if (ACTION.atkDown) fn.atkDown = new NativeFunction(ACTION.atkDown, "void", ["pointer"]);
    if (ACTION.atkUp) fn.atkUp = new NativeFunction(ACTION.atkUp, "void", ["pointer"]);
    if (ACTION.defDown) fn.defDown = new NativeFunction(ACTION.defDown, "void", ["pointer"]);
    if (ACTION.defUp) fn.defUp = new NativeFunction(ACTION.defUp, "void", ["pointer"]);
    if (ACTION.fever) fn.fever = new NativeFunction(ACTION.fever, "void", ["pointer", "int"]);
    if (ACTION.issue) fn.issue = new NativeFunction(ACTION.issue, "void", ["pointer"]);
    if (ACTION.heavy) fn.heavy = new NativeFunction(ACTION.heavy, "void", ["pointer"]);
    if (ACTION.dash) fn.dash = new NativeFunction(ACTION.dash, "void", ["pointer"]);

    buildMoveDelegate(img);

    // 属性卡片弹窗
    try {
      var pk = getClass(img, "Kengo", "AbilitySelectPopupUI");
      if (pk) {
        ACTION.popupUpdate = methodAddr(pk, "Update", 0);
        ACTION.onSelect = methodAddr(pk, "OnSelectAbility", 1);
        var cf = fieldOf(pk, "mCandidates");
        ACTION.candOff = cf ? api.fldOff(cf) : null;
        if (ACTION.onSelect) fn.select = new NativeFunction(ACTION.onSelect, "void", ["pointer", "int"]);
        if (ACTION.popupUpdate) {
          Interceptor.attach(ACTION.popupUpdate, {
            onEnter: function (a) { POPUP = a[0]; STATE.popupTs = Date.now(); readCandidates(); },
            onLeave: function () { drain(); }
          });
        }
      }
    } catch (e) { STATE.lastErr = "popup: " + e; }

    // 主线程：捕获 handler + 装 delegate + 消费
    if (!ACTION.update) throw new Error("no PlayerInputHandler.Update");
    Interceptor.attach(ACTION.update, {
      onEnter: function (a) {
        HANDLER = a[0]; STATE.handler = HANDLER; STATE.updates++;
        installDelegate();
      },
      onLeave: function () { drain(); }
    });

    try {
      var cmk = getClass(img, "Kengo", "CharacterManager");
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

  function readCandidates() {
    try {
      if (!POPUP || POPUP.isNull() || ACTION.candOff === null || ACTION.candOff === undefined) return;
      var arr = POPUP.add(ACTION.candOff).readPointer();
      if (arr && !arr.isNull()) {
        var n = arr.add(0x18).readInt();
        if (n !== STATE.cardCount) {
          STATE.cardCount = n; STATE.navDir = 0;
          try { send({ type: "popup", count: n }); } catch (e) {}
        }
      }
    } catch (e) {}
  }

  function popupOpen() { return !!(POPUP && !POPUP.isNull() && (Date.now() - STATE.popupTs) < 400); }

  function reconcileDefense() {
    if (!HANDLER || HANDLER.isNull()) return;
    var want = STATE.defStick || STATE.defKey;
    try {
      if (want && !STATE.defActive) { if (fn.defDown) fn.defDown(HANDLER); STATE.defActive = true; }
      else if (!want && STATE.defActive) { if (fn.defUp) fn.defUp(HANDLER); STATE.defActive = false; }
    } catch (e) { STATE.errors++; STATE.lastErr = "reconcile: " + e; }
  }

  function drain() {
    if (!STATE.ready || !HANDLER || HANDLER.isNull()) return;
    STATE.queue = Q.length;
    while (Q.length) {
      var it = Q.shift();
      try {
        if (it.ts && (Date.now() - it.ts) > 1200) continue;
        exec(it.action, it.value);
        STATE.executed++;
      } catch (e) { STATE.errors++; STATE.lastErr = it.action + ": " + e; }
    }
    STATE.queue = 0;
  }

  function exec(action, value) {
    switch (action) {
      case "ATTACK": if (fn.atkDown) fn.atkDown(HANDLER); if (fn.atkUp) fn.atkUp(HANDLER); break;
      case "ATTACK_DOWN": if (fn.atkDown) fn.atkDown(HANDLER); break;
      case "ATTACK_UP": if (fn.atkUp) fn.atkUp(HANDLER); break;
      case "DEFEND_DOWN": STATE.defKey = true; reconcileDefense(); break;
      case "DEFEND_UP": STATE.defKey = false; reconcileDefense(); break;
      case "DEFEND": STATE.defKey = true; reconcileDefense(); STATE.defKey = false; reconcileDefense(); break;
      case "FEVER": if (fn.fever) fn.fever(HANDLER, 1); break;
      case "ISSUE": if (fn.issue) fn.issue(HANDLER); break;
      case "SKILL_1": { var a1 = getMAction(); if (!a1) throw new Error("mAction unresolved"); if (fn.heavy) fn.heavy(a1); break; }
      case "SKILL_2": { var a2 = getMAction(); if (!a2) throw new Error("mAction unresolved"); if (fn.dash) fn.dash(a2); break; }
      case "RECONCILE": reconcileDefense(); break;
      case "SELECT_CARD":
        if (fn.select && POPUP && !POPUP.isNull()) { STATE.lastSelect = value | 0; fn.select(POPUP, value | 0); }
        break;
      default: throw new Error("unknown action " + action);
    }
  }

  function objClassOf(p) { try { if (!p || p.isNull()) return null; var k = p.readPointer(); return rs(api.clsName(k)); } catch (e) { return "<err>"; } }
  function getMAction() {
    if (!HANDLER || HANDLER.isNull()) return null;
    if (STATE.mActionOffset === null) {
      try {
        var pk = getClass(getImage(), "Kengo", "PlayerInputHandler");
        var f = fieldOf(pk, "mAction");
        STATE.mActionOffset = f ? api.fldOff(f) : null;
      } catch (e) {}
    }
    var off = STATE.mActionOffset;
    if (off === null || off === undefined) return null;
    var v = null;
    try { v = HANDLER.add(off).readPointer(); } catch (e) { return null; }
    if (v && !v.isNull() && objClassOf(v) === "ActionController") { STATE.mAction = v; return v; }
    return null;
  }

  // ---------- 摇杆路由 ----------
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
      else if (y <= -STATE.navThreshold) dir = -2;
      if (dir !== STATE.navDir) {
        STATE.navDir = dir;
        if (dir === -1) Q.push({ action: "SELECT_CARD", value: 0, ts: Date.now() });
        else if (dir === 1) Q.push({ action: "SELECT_CARD", value: Math.max(0, STATE.cardCount - 1), ts: Date.now() });
        else if (dir === -2 && STATE.cardCount >= 3) Q.push({ action: "SELECT_CARD", value: 1, ts: Date.now() });
      }
      STATE.queue = Q.length;
      return { mode: "nav", dir: dir, count: STATE.cardCount };
    }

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
      // 脚本卸载前还原 delegate，避免游戏调用已释放的 trampoline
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
        popupOpen: popupOpen(), cardCount: STATE.cardCount, lastSelect: STATE.lastSelect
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
