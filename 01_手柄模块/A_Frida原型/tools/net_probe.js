(function(){
var SO="libil2cpp.so";
function nf(k,r,a){var p=Module.findExportByName(SO,k);return p?new NativeFunction(p,r,a):null;}
function rs(p){try{return (!p||p.isNull())?"":(Memory.readUtf8String(p)||"");}catch(e){return "";}}
function mstr(s){return Memory.allocUtf8String(s);}
function cstr(sp){try{if(!sp||sp.isNull())return "";var n=sp.add(16).readInt();if(n<0||n>200000)return "<bad>";return Memory.readUtf16String(sp.add(20),Math.min(n,200));}catch(e){return "<err>";}}
var api={
 domainGet:nf("il2cpp_domain_get","pointer",[]),attach:nf("il2cpp_thread_attach","pointer",["pointer"]),
 asms:nf("il2cpp_domain_get_assemblies","pointer",["pointer","pointer"]),asmImg:nf("il2cpp_assembly_get_image","pointer",["pointer"]),
 imgName:nf("il2cpp_image_get_name","pointer",["pointer"]),clsFromName:nf("il2cpp_class_from_name","pointer",["pointer","pointer","pointer"]),
 clsMeths:nf("il2cpp_class_get_methods","pointer",["pointer","pointer"]),methName:nf("il2cpp_method_get_name","pointer",["pointer"]),
 methArgc:nf("il2cpp_method_get_param_count","uint32",["pointer"]),methParam:nf("il2cpp_method_get_param","pointer",["pointer","uint32"]),
 typeName:nf("il2cpp_type_get_name","pointer",["pointer"]),clsName:nf("il2cpp_class_get_name","pointer",["pointer"]),
 clsNs:nf("il2cpp_class_get_namespace","pointer",["pointer"]),clsFields:nf("il2cpp_class_get_fields","pointer",["pointer","pointer"]),
 fldName:nf("il2cpp_field_get_name","pointer",["pointer"]),fldOff:nf("il2cpp_field_get_offset","int",["pointer"])
};
var base=Process.getModuleByName(SO).base;
function img(name){var d=api.domainGet();try{api.attach(d);}catch(e){}var sp=Memory.alloc(8);sp.writeUInt(0);var arr=api.asms(d,sp),c=sp.readUInt();for(var i=0;i<c;i++){var asm=arr.add(i*Process.pointerSize).readPointer();var im=api.asmImg(asm);if(im&&!im.isNull()&&rs(api.imgName(im))===name)return im;}return null;}
function getCls(ns,name){var im=img("Assembly-CSharp.dll");if(!im)return null;var k=api.clsFromName(im,mstr(ns),mstr(name));return (k&&!k.isNull())?k:null;}
function tn(t){try{return rs(api.typeName(t));}catch(e){return "?";}}
function rva(p){try{return p?"0x"+p.sub(base).toString(16):null;}catch(e){return null;}}

// 逐字段打印实例对象的字符串字段
function objStrings(obj,cls){
 if(!obj||obj.isNull())return {};
 var k=getCls("Kengo",cls);if(!k)return {};
 var out={},it=Memory.alloc(Process.pointerSize);it.writePointer(ptr(0));var f;
 while((f=api.clsFields(k,it))&&!f.isNull()){
  var nm=rs(api.fldName(f)),off=api.fldOff(f);
  if(off<=0)continue;
  try{
   var vp=obj.add(off).readPointer();
   if(vp&&!vp.isNull()){var s=cstr(vp);if(s&&s.length>2&&s.length<300)out[nm]=s;}
  }catch(e){}
 }
 return out;
}

var hooked=0,seen={};
function hookMethod(cls, mn, kind){
 var k=getCls("Kengo",cls);if(!k)return 0;
 var it=Memory.alloc(Process.pointerSize);it.writePointer(ptr(0));var m,n=0,c=0;
 while((m=api.clsMeths(k,it))&&!m.isNull()&&n<600){
  n++;
  if(rs(api.methName(m))!==mn)continue;
  var addr=m.readPointer(),key=addr.toString();
  if(seen[key])continue;seen[key]=1;
  var ac=api.methArgc(m),ps=[];
  for(var i=0;i<ac;i++)ps.push(tn(api.methParam(m,i)));
  if(kind==="post"){
   Interceptor.attach(addr,{onEnter:function(a){
    try{
     var rec={t:"post",cls:cls+"."+mn,args:ps.join(","),path:(ac>=1?cstr(a[1]):null),fields:objStrings(a[0],cls)};
     send(rec);
    }catch(e){send({t:"err",err:""+e});}
   }});
  }else{
   Interceptor.attach(addr,{onEnter:function(a){try{send({t:"hit",cls:cls+"."+mn,args:ps.join(","),fields:objStrings(a[0],cls)});}catch(e){}}});
  }
  c++;hooked++;
 }
 return c;
}

rpc.exports={
 staticPtrs:function(ns,cls,count){
  var k=getCls(ns,cls);if(!k)return "no cls";
  var sd=null;
  try{ sd=api.classStaticData?api.classStaticData(k):null; }catch(e){ return "no staticData api"; }
  if(!sd||sd.isNull())return "static data null";
  var out=[];
  for(var i=0;i<count;i++){
   try{
    var p=sd.add(i*Process.pointerSize).readPointer();
    out.push(p&&!p.isNull()?cstr(p):null);
   }catch(e){ out.push("ERR"); }
  }
  return out;
 },
 meta:function(){
  return {
   ServerComm:{rva_note:"Post/SendRequest",methods:(function(){
     var k=getCls("Kengo","ServerComm"),o=[],it=Memory.alloc(Process.pointerSize);it.writePointer(ptr(0));var m;
     while((m=api.clsMeths(k,it))&&!m.isNull())o.push(rs(api.methName(m))+"@"+rva(m.readPointer()));
     return o;})()},
   hooked:hooked
  };
 },
 install:function(){
  var r={};
  r.post1=hookMethod("ServerComm","Post","post");
  r.sendReq=hookMethod("ServerComm","SendRequest","post");
  r.loginOk=hookMethod("ServerLogin","OnLoginSuccess","hit");
  r.onErr=hookMethod("ServerComm","OnError","hit");
  r.awake=hookMethod("ServerComm","Awake","hit");
  r.queryUrl=hookMethod("ServerComm","QueryServerUrl","hit");
  r.setCustom=hookMethod("ServerComm","SetCustomServer","hit");
  return r;
 }
};
})();
