// Probe: enumerate il2cpp assemblies/classes and figure out where the
// native code pointer lives inside MethodInfo (version v39 / Unity 6).
const MOD = 'libil2cpp.so';

function sym(name) {
  try { const m = Process.getModuleByName(MOD); if (m && m.getExportByName) return m.getExportByName(name); } catch (e) {}
  try { return Module.getExportByName(MOD, name); } catch (e) {}
  try { return Module.findExportByName(MOD, name); } catch (e) {}
  throw new Error('sym not found: ' + name);
}

const lib = Process.getModuleByName(MOD);
const base = lib.base;
const end = base.add(lib.size);

const domainGet = new NativeFunction(sym('il2cpp_domain_get'), 'pointer', []);
const domainGetAssemblies = new NativeFunction(sym('il2cpp_domain_get_assemblies'), 'pointer', ['pointer', 'pointer']);
const assemblyGetImage = new NativeFunction(sym('il2cpp_assembly_get_image'), 'pointer', ['pointer']);
const imageGetClassCount = new NativeFunction(sym('il2cpp_image_get_class_count'), 'uint32', ['pointer']);
const imageGetClass = new NativeFunction(sym('il2cpp_image_get_class'), 'pointer', ['pointer', 'uint32']);
const classGetName = new NativeFunction(sym('il2cpp_class_get_name'), 'pointer', ['pointer']);
const classGetNamespace = new NativeFunction(sym('il2cpp_class_get_namespace'), 'pointer', ['pointer']);
const classGetMethods = new NativeFunction(sym('il2cpp_class_get_methods'), 'pointer', ['pointer', 'pointer']);
const methodGetName = new NativeFunction(sym('il2cpp_method_get_name'), 'pointer', ['pointer']);
const methodGetParamCount = new NativeFunction(sym('il2cpp_method_get_param_count'), 'uint32', ['pointer']);

function cstr(p) { try { return p.isNull() ? '' : p.readCString(); } catch (e) { return '<?>'; } }

function slotInfo(m) {
  const out = [];
  for (let off = 0; off <= 0x38; off += 8) {
    try {
      const v = m.add(off).readPointer();
      out.push(off + ':' + v + (v.compare(base) >= 0 && v.compare(end) < 0 ? '*' : ''));
    } catch (e) { out.push(off + ':err'); }
  }
  return out;
}

const TARGETS = [
  ['System', 'String'],
  ['UnityEngine', 'Transform'],
  ['UnityEngine', 'MonoBehaviour'],
  ['System', 'Object'],
];

function probe() {
  const domain = domainGet();
  const countPtr = Memory.alloc(Process.pointerSize);
  const asms = domainGetAssemblies(domain, countPtr);
  const n = countPtr.readU32();
  const res = { base: base.toString(), size: lib.size, assemblies: n, totalClasses: 0, found: [], controllerish: [] };

  for (let ai = 0; ai < n; ai++) {
    const asm = asms.add(ai * Process.pointerSize).readPointer();
    if (asm.isNull()) continue;
    const img = assemblyGetImage(asm);
    if (img.isNull()) continue;
    const cc = imageGetClassCount(img);
    res.totalClasses += cc;
    for (let ci = 0; ci < cc; ci++) {
      const klass = imageGetClass(img, ci);
      if (klass.isNull()) continue;
      const name = cstr(classGetName(klass));
      const ns = cstr(classGetNamespace(klass));
      const full = ns ? ns + '.' + name : name;

      const isTarget = TARGETS.some(t => t[0] === ns && t[1] === name);
      const isCtrl = /Player|Battle|Controller|Character|Combat|Hero|Actor|Unit|Weapon/i.test(name);

      if (!isTarget && !isCtrl) continue;

      const iter = Memory.alloc(Process.pointerSize);
      iter.writePointer(ptr(0));
      let m, cnt = 0;
      const methods = [];
      while ((m = classGetMethods(klass, iter)) && !m.isNull() && cnt < 4) {
        methods.push({ name: cstr(methodGetName(m)), params: methodGetParamCount(m), slots: slotInfo(m) });
        cnt++;
      }
      const rec = { cls: full, methods };
      if (isTarget) res.found.push(rec);
      else res.controllerish.push(rec);
    }
  }
  // trim controllerish
  res.controllerish = res.controllerish.slice(0, 40);
  return res;
}

rpc.exports = { probe };
