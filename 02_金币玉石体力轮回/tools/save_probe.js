(function(){
var SO="libil2cpp.so";
function nf(k,r,a){var p=Module.findExportByName(SO,k);return p?new NativeFunction(p,r,a):null;}
function rs(p){try{return (!p||p.isNull())?"":(Memory.readUtf8String(p)||"");}catch(e){return "";}}
function mstr(s){return Memory.allocUtf8String(s);}
// IL2CPP string: [klass][monitor][int32 len][utf16 chars]
function cstr(sp){try{if(!sp||sp.isNull())return "";var n=sp.add(16).readInt();if(n<0||n>400000)return "<bad>";return Memory.readUtf16String(sp.add(20),Math.min(n,96));}catch(e){return "<err>";}}
var api={
 domainGet:nf("il2cpp_domain_get","pointer",[]),attach:nf("il2cpp_thread_attach","pointer",["pointer"]),
 asms:nf("il2cpp_domain_get_assemblies","pointer",["pointer","pointer"]),asmImg:nf("il2cpp_assembly_get_image","pointer",["pointer"]),
 imgName:nf("il2cpp_image_get_name","pointer",["pointer"]),clsFromName:nf("il2cpp_class_from_name","pointer",["pointer","pointer","pointer"]),
 clsFields:nf("il2cpp_class_get_fields","pointer",["pointer","pointer"]),fldName:nf("il2cpp_field_get_name","pointer",["pointer"]),
 fldOff:nf("il2cpp_field_get_offset","int",["pointer"]),fldType:nf("il2cpp_field_get_type","pointer",["pointer"]),
 fldFlags:nf("il2cpp_field_get_flags","uint32",["pointer"]),
 clsMeths:nf("il2cpp_class_get_methods","pointer",["pointer","pointer"]),methName:nf("il2cpp_method_get_name","pointer",["pointer"]),
 methArgc:nf("il2cpp_method_get_param_count","uint32",["pointer"]),methParam:nf("il2cpp_method_get_param","pointer",["pointer","uint32"]),
 methRet:nf("il2cpp_method_get_return_type","pointer",["pointer"]),typeName:nf("il2cpp_type_get_name","pointer",["pointer"]),
 clsName:nf("il2cpp_class_get_name","pointer",["pointer"]),clsNs:nf("il2cpp_class_get_namespace","pointer",["pointer"]),
 imgClassCount:nf("il2cpp_image_get_class_count","uint32",["pointer"]),imgClass:nf("il2cpp_image_get_class","pointer",["pointer","uint32"]),
 methFlags:nf("il2cpp_method_get_flags","uint32",["pointer","pointer"]),
 classStaticData:nf("il2cpp_class_get_static_field_data","pointer",["pointer"])
};
var base=Process.getModuleByName(SO).base;
var IMGS={};
function img(name){
 if(IMGS[name]!==undefined)return IMGS[name];
 var d=api.domainGet();try{api.attach(d);}catch(e){}
 var sp=Memory.alloc(8);sp.writeUInt(0);
 var arr=api.asms(d,sp),c=sp.readUInt(),found=null;
 for(var i=0;i<c;i++){
  var asm=arr.add(i*Process.pointerSize).readPointer();
  var im=api.asmImg(asm);
  if(im&&!im.isNull()&&rs(api.imgName(im))===name){found=im;break;}
 }
 IMGS[name]=found;return found;
}
function tn(t){try{return rs(api.typeName(t));}catch(e){return "?";}}
function rva(p){try{return p?"0x"+p.sub(base).toString(16):null;}catch(e){return null;}}
function getCls(ns,name){var im=img("Assembly-CSharp.dll");if(!im)return null;var k=api.clsFromName(im,mstr(ns),mstr(name));return (k&&!k.isNull())?k:null;}

function dumpClass(ns,name){
 var k=getCls(ns,name);if(!k)return {cls:ns+"."+name,err:"not found"};
 var out={cls:ns+"."+name,fields:[],methods:[]};
 var it=Memory.alloc(Process.pointerSize);it.writePointer(ptr(0));var f;
 while((f=api.clsFields(k,it))&&!f.isNull()){
  var fl=api.fldFlags?api.fldFlags(f):0;
  out.fields.push({name:rs(api.fldName(f)),type:tn(api.fldType(f)),off:api.fldOff(f),stat:!!(fl&0x10)});
 }
 var mi=Memory.alloc(Process.pointerSize);mi.writePointer(ptr(0));var m,n=0;
 while((m=api.clsMeths(k,mi))&&!m.isNull()&&n<500){
  n++;var ac=api.methArgc(m),ps=[];
  for(var i=0;i<ac;i++)ps.push(tn(api.methParam(m,i)));
  var mf=0;try{mf=api.methFlags?api.methFlags(m,null):0;}catch(e){}
  out.methods.push({name:rs(api.methName(m)),argc:ac,args:ps.join(","),ret:tn(api.methRet(m)),stat:!!(mf&16),rva:rva(m.readPointer())});
 }
 return out;
}

var hooked={};
function hookPP(ns,cls,meth,argc,tag){
 var im=img("UnityEngine.CoreModule.dll");if(!im)return false;
 var k=api.clsFromName(im,mstr(ns),mstr(cls));if(!k||k.isNull())return false;
 var mi=null,it=null,cnt=0;
 // 用遍历代替 get_method_from_name，避免重载歧义
 var miIt=Memory.alloc(Process.pointerSize);miIt.writePointer(ptr(0));var m;
 while((m=api.clsMeths(k,miIt))&&!m.isNull()&&cnt<400){
  cnt++;
  if(rs(api.methName(m))===meth&&api.methArgc(m)===argc){mi=m;break;}
 }
 if(!mi)return false;
 var addr=mi.readPointer();
 if(hooked[addr.toString()])return true;
 hooked[addr.toString()]=1;
 Interceptor.attach(addr,{onEnter:function(a){
   try{
     var kv={t:"pp",tag:tag,fn:cls+"."+meth,key:(argc>=1?cstr(a[1]):null)};
     if(argc===2){var v=cstr(a[2]);kv.vlen=v.length;kv.head=v.substring(0,24);kv.tail=v.substring(Math.max(0,v.length-8));}
     send(kv);
   }catch(e){send({t:"pp_err",err:""+e});}
 }});
 return true;
}

rpc.exports={
 dump:function(list){
  var out=[];
  for(var i=0;i<list.length;i++){out.push(dumpClass(list[i][0],list[i][1]));}
  return out;
 },
 scanSaveMethods:function(){
  var im=img("Assembly-CSharp.dll");if(!im)return "no img";
  var out=[],cc=api.imgClassCount(im);
  for(var i=0;i<cc;i++){
   var k=api.imgClass(im,i);if(!k||k.isNull())continue;
   if(rs(api.clsNs(k))!=="Kengo")continue;
   var cn=rs(api.clsName(k));
   var mi=Memory.alloc(Process.pointerSize);mi.writePointer(ptr(0));var m,n=0;
   while((m=api.clsMeths(k,mi))&&!m.isNull()&&n<800){
    n++;var mn=rs(api.methName(m));
    if(/^(Save|SaveAll|SaveLocal|SaveData|SaveGame|Flush|WriteLocal|WriteSave)/.test(mn)){
     var ac=api.methArgc(m),ps=[];
     for(var j=0;j<ac;j++)ps.push(tn(api.methParam(m,j)));
     out.push({cls:cn,mn:mn,args:ps.join(","),ret:tn(api.methRet(m)),rva:rva(m.readPointer())});
    }
   }
  }
  return out;
 },
 callStatic0:function(ns,cls,mn){
  var k=getCls(ns,cls);if(!k)return "no cls";
  var miIt=Memory.alloc(Process.pointerSize);miIt.writePointer(ptr(0));var m,found=null;
  while((m=api.clsMeths(k,miIt))&&!m.isNull()){
   if(rs(api.methName(m))===mn&&api.methArgc(m)===0){found=m;break;}
  }
  if(!found)return "no method";
  try{
   var fn=new NativeFunction(found.readPointer(),"pointer",[]);
   var r=fn();
   return {ret:"ptr",value:r?r.toString():null,str:cstr(r)};
  }catch(e){return "call ERR:"+e;}
 },
 staticInfo:function(){
  var im=img("Assembly-CSharp.dll");if(!im)return "no img";
  var k=api.clsFromName(im,mstr("Kengo"),mstr("LocalDataSerializer"));
  if(!k||k.isNull())return "no cls";
  var out={};
  var it=Memory.alloc(Process.pointerSize);it.writePointer(ptr(0));var f;
  while((f=api.clsFields(k,it))&&!f.isNull()){
   var fl=api.fldFlags?api.fldFlags(f):0;
   if(!(fl&0x10))continue;
   var nm=rs(api.fldName(f)),ty=tn(api.fldType(f));
   var buf=Memory.alloc(16);for(var b=0;b<16;b++)buf.add(b).writeU8(0);
   try{api.staticGet(f,buf);}catch(e){out[nm]="ERR";continue;}
   if(ty==="System.String"){out[nm]=cstr(buf.readPointer());}
   else if(ty==="System.Boolean"){out[nm]=!!buf.readU8();}
   else if(ty==="System.Byte[]"){
    try{
     var arr=buf.readPointer(),len=arr.add(0x18).readInt();
     var n2=Math.min(len,64),raw=arr.add(0x20).readByteArray(n2),u=new Uint8Array(raw),hx="";
     for(var i2=0;i2<u.length;i2++)hx+=("0"+u[i2].toString(16)).slice(-2);
     out[nm]={len:len,hex:hx};
    }catch(e){out[nm]="read ERR";}
   }
   else out[nm]=ty;
  }
  return out;
 },
 scanSaveClasses:function(){
  // 全量扫 Kengo.* 中名字带 Save/Local/Storage/Prefs/Serialize 的类
  var im=img("Assembly-CSharp.dll");if(!im)return "no img";
  var out=[],cc=api.imgClassCount(im);
  for(var i=0;i<cc;i++){
   var k=api.imgClass(im,i);if(!k||k.isNull())continue;
   var cn=rs(api.clsName(k)),ns=rs(api.clsNs(k));
   if(ns!=="Kengo"&&ns!=="LmgLib")continue;
   if(!/Save|Local|Storage|Prefs|Serial|Crypt|Data(Util|Base|Manager)$/i.test(cn))continue;
   out.push(ns+"."+cn);
  }
  return out;
 },
 hooks:function(){
  return {
   SetString:hookPP("UnityEngine","PlayerPrefs","SetString",2,"W"),
   GetString:hookPP("UnityEngine","PlayerPrefs","GetString",2,"R"),
   Save:hookPP("UnityEngine","PlayerPrefs","Save",0,"S")
  };
 }
};
})();
