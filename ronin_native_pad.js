/*
 * ronin_native_pad.js  《浪人：末代武士》原生手柄适配 - Frida 核心脚本
 *
 * 设计要点：
 *  - 通过 il2cpp 导出 API 运行时按“类名+方法名”解析真实地址（metadata v39 无法静态 dump，运行时解析更稳、免 RVA 硬编码）。
 *  - 必须主线程执行：手柄事件只入队；挂在 Kengo.PlayerInputHandler.Update(float) 的钩子里，
 *    在 Update 结束后（onLeave，仍是 Unity 主线程）消费队列，调用游戏自己的输入函数。
 *  - 直接复用游戏输入入口：OnAtkDown/Up、OnDefDown/Up、OnFeverInput —— 点击/长按、弹反/格挡、
 *    连招时序全部交给引擎判定，避免误操作。
 *  - rpc.exports.pushEvent(action, value) 由 bridge 投递。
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
    methFromName: nf("il2cpp_class_get_method_from_name", "pointer", ["pointer", "pointer", "int"]),
    methName: nf("il2cpp_method_get_name", "pointer", ["pointer"]),
    clsName: nf("il2cpp_class_get_name", "pointer", ["pointer"])
  };

  var STATE = {
    ready: false,
    handler: null,
    updates: 0,
    executed: 0,
    errors: 0,
    lastErr: null,
    queue: 0,
    ticks: 0,
    resolved: {},
    base: null,
    rva: {},
    mActionOffset: null,
    mAction: null
  };

  var Q = [];             // 待执行动作队列
  var HANDLER = null;     // 最近一帧的 PlayerInputHandler 实例
  var fn = {};            // 解析出的 NativeFunction
  var ACTION = {};        // 解析出的地址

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
  function rvaOf(addr) {
    try { return addr && STATE.base ? "0x" + addr.sub(STATE.base).toString(16) : null; } catch (e) { return null; }
  }

  function resolve() {
    var img = getImage();
    if (!img) throw new Error("no Assembly-CSharp image");
    STATE.base = Process.getModuleByName(SO).base;

    var pik = getClass(img, "Kengo", "PlayerInputHandler");
    if (!pik) throw new Error("no Kengo.PlayerInputHandler");

    ACTION.update = methodAddr(pik, "Update", 1);
    ACTION.atkDown = methodAddr(pik, "OnAtkDown", 0);
    ACTION.atkUp = methodAddr(pik, "OnAtkUp", 0);
    ACTION.atkInput = methodAddr(pik, "OnAtkInput", 1);
    ACTION.defDown = methodAddr(pik, "OnDefDown", 0);
    ACTION.defUp = methodAddr(pik, "OnDefUp", 0);
    ACTION.defInput = methodAddr(pik, "OnDefInput", 1);
    ACTION.fever = methodAddr(pik, "OnFeverInput", 1);
    ACTION.issue = methodAddr(pik, "IssueAttack", 0);

    // 技能：ActionController 上的重击/冲刺/反击（需要 PlayerInputHandler.mAction 实例）
    var ack = getClass(img, "Kengo", "ActionController");
    ACTION.heavy = ack ? methodAddr(ack, "StartHeavyAttack", 0) : null;
    ACTION.dash = ack ? methodAddr(ack, "StartDashAttack", 0) : null;
    ACTION.counter = ack ? methodAddr(ack, "StartCounterAttack", 1) : null;

    // 生成 NativeFunction（实例方法：第 0 个参数是 this）
    if (ACTION.atkDown) fn.atkDown = new NativeFunction(ACTION.atkDown, "void", ["pointer"]);
    if (ACTION.atkUp) fn.atkUp = new NativeFunction(ACTION.atkUp, "void", ["pointer"]);
    if (ACTION.atkInput) fn.atkInput = new NativeFunction(ACTION.atkInput, "void", ["pointer", "int"]);
    if (ACTION.defDown) fn.defDown = new NativeFunction(ACTION.defDown, "void", ["pointer"]);
    if (ACTION.defUp) fn.defUp = new NativeFunction(ACTION.defUp, "void", ["pointer"]);
    if (ACTION.defInput) fn.defInput = new NativeFunction(ACTION.defInput, "void", ["pointer", "int"]);
    if (ACTION.fever) fn.fever = new NativeFunction(ACTION.fever, "void", ["pointer", "int"]);
    if (ACTION.issue) fn.issue = new NativeFunction(ACTION.issue, "void", ["pointer"]);
    if (ACTION.heavy) fn.heavy = new NativeFunction(ACTION.heavy, "void", ["pointer"]);
    if (ACTION.dash) fn.dash = new NativeFunction(ACTION.dash, "void", ["pointer"]);

    STATE.resolved = {};
    for (var k in fn) if (fn[k]) STATE.resolved[k] = true;
    for (var m in ACTION) STATE.rva[m] = rvaOf(ACTION[m]);

    if (!ACTION.update) throw new Error("no PlayerInputHandler.Update");

    // 主线程钩子：捕获玩家输入处理器实例，并在 Update 之后消费队列
    Interceptor.attach(ACTION.update, {
      onEnter: function (a) {
        HANDLER = a[0];
        STATE.handler = HANDLER;
        STATE.updates++;
      },
      onLeave: function () { drain(); }
    });

    // 傅底：战斗管理器每帧 OnUpdate（也是主线程），作心跳与备用消费点
    try {
      var cmk = getClass(img, "Kengo", "CharacterManager");
      var cmUpd = cmk ? methodAddr(cmk, "OnUpdate", 1) : null;
      if (cmUpd) {
        ACTION.cmUpdate = cmUpd;
        STATE.rva.cmUpdate = rvaOf(cmUpd);
        Interceptor.attach(cmUpd, {
          onEnter: function () { STATE.ticks++; },
          onLeave: function () { drain(); }
        });
      }
    } catch (e) {}

    STATE.ready = true;
  }

  function objClassOf(p) { try { if (!p || p.isNull()) return null; var k = p.readPointer(); return rs(api.clsName(k)); } catch (e) { return "<err>"; } }
  // 取 PlayerInputHandler.mAction（ActionController 实例）；自动判定 field offset 是否含 0x10 对象头
  function getMAction() {
    if (!HANDLER || HANDLER.isNull()) return null;
    if (STATE.mActionOffset === null) {
      try {
        var img = getImage(); var pik = getClass(img, "Kengo", "PlayerInputHandler");
        var it = Memory.alloc(Process.pointerSize); it.writePointer(ptr(0));
        var f;
        while ((f = api.clsFields(pik, it)) && !f.isNull()) {
          if (rs(api.fldName(f)) === "mAction") { STATE.mActionOffset = api.fldOff(f); break; }
        }
      } catch (e) {}
    }
    var off = STATE.mActionOffset;
    if (off === null || off === undefined) return null;
    var cands = [off, 0x10 + off];
    for (var i = 0; i < cands.length; i++) {
      try {
        var v = HANDLER.add(cands[i]).readPointer();
        if (v && !v.isNull() && objClassOf(v) === "ActionController") { STATE.mActionOffset = cands[i]; STATE.mAction = v; return v; }
      } catch (e) {}
    }
    return null;
  }

  function drain() {
    if (!STATE.ready || !HANDLER || HANDLER.isNull()) return;
    STATE.queue = Q.length;
    while (Q.length) {
      var it = Q.shift();
      try {
        if (it.ts && (Date.now() - it.ts) > 1000) { STATE.queue = Q.length; continue; } // 丢弃过期事件，避免进战斗瞬间爆发
        exec(it.action, it.value); STATE.executed++;
      }
      catch (e) { STATE.errors++; STATE.lastErr = it.action + ": " + e; }
    }
    STATE.queue = 0;
  }

  function exec(action, value) {
    switch (action) {
      case "ATTACK":            // 单次点按
        if (fn.atkDown) fn.atkDown(HANDLER);
        if (fn.atkUp) fn.atkUp(HANDLER);
        break;
      case "ATTACK_DOWN": if (fn.atkDown) fn.atkDown(HANDLER); break;
      case "ATTACK_UP": if (fn.atkUp) fn.atkUp(HANDLER); break;
      case "DEFEND_DOWN": if (fn.defDown) fn.defDown(HANDLER); break;
      case "DEFEND": if (fn.defDown) fn.defDown(HANDLER); if (fn.defUp) fn.defUp(HANDLER); break;
      case "DEFEND_UP": if (fn.defUp) fn.defUp(HANDLER); break;
      case "FEVER": if (fn.fever) fn.fever(HANDLER, 1); break;      // 奥义/必杀
      case "FEVER_UP": if (fn.fever) fn.fever(HANDLER, 0); break;
      case "ISSUE": if (fn.issue) fn.issue(HANDLER); break;
      case "SKILL_1": {           // 重击
        var ac1 = getMAction();
        if (!ac1) throw new Error("mAction unresolved");
        if (fn.heavy) fn.heavy(ac1); else throw new Error("no StartHeavyAttack");
        break; }
      case "SKILL_2": {           // 冲刺攻击
        var ac2 = getMAction();
        if (!ac2) throw new Error("mAction unresolved");
        if (fn.dash) fn.dash(ac2); else throw new Error("no StartDashAttack");
        break; }
      default: throw new Error("unknown action " + action);
    }
  }

  function boot() {
    if (!Module.findBaseAddress(SO)) { setTimeout(boot, 300); return; }
    try { resolve(); }
    catch (e) { STATE.lastErr = "resolve: " + e; setTimeout(boot, 1000); }
  }
  boot();

  rpc.exports = {
    status: function () {
      return {
        ready: STATE.ready,
        base: STATE.base ? STATE.base.toString() : null,
        handler: STATE.handler ? STATE.handler.toString() : null,
        updates: STATE.updates,
        ticks: STATE.ticks,
        executed: STATE.executed,
        errors: STATE.errors,
        lastErr: STATE.lastErr,
        queue: STATE.queue,
        mActionOffset: STATE.mActionOffset,
        resolved: STATE.resolved,
        rva: STATE.rva
      };
    },
    pushEvent: function (action, value) { Q.push({ action: action, value: value, ts: Date.now() }); STATE.queue = Q.length; return Q.length; },
    // 调试：读取 PlayerInputHandler 各字段偏移；对 mPlayer/mAction 校验指针指向的类名，
    // 同时报告 offset 是否含 0x10 对象头，确定读取方式。
    fieldMap: function () {
      try {
        var img = getImage();
        var pik = getClass(img, "Kengo", "PlayerInputHandler");
        var it = Memory.alloc(Process.pointerSize); it.writePointer(ptr(0));
        var out = [];
        var f;
        function klassOf(p) {
          try { if (!p || p.isNull()) return null; var k = p.readPointer(); return rs(api.clsName(k)); } catch (e) { return "<err>"; }
        }
        while ((f = api.clsFields(pik, it)) && !f.isNull()) {
          var name = rs(api.fldName(f)), off = api.fldOff(f);
          var rec = { name: name, off: off };
          if ((name === "mPlayer" || name === "mAction") && HANDLER && !HANDLER.isNull()) {
            rec.ptrAtOff = klassOf(HANDLER.add(off).readPointer());
            rec.ptrAtOffPlus16 = klassOf(HANDLER.add(0x10 + off).readPointer());
          }
          out.push(rec);
        }
        return out;
      } catch (e) { return { err: "" + e }; }
    }
  };
})();
