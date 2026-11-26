(function(){
var SO="libil2cpp.so";
function nf(k,r,a){var p=Module.findExportByName(SO,k);return p?new NativeFunction(p,r,a):null;}
function rs(p){try{return (!p||p.isNull())?"":(Memory.readUtf8String(p)||"");}catch(e){return "";}}
function mstr(s){return Memory.allocUtf8String(s);}
var api={domainGet:nf("il2cpp_domain_get","pointer",[]),attach:nf("il2cpp_thread_attach","pointer",["pointer"]),asms:nf("il2cpp_domain_get_assemblies","pointer",["pointer","pointer"]),asmImg:nf("il2cpp_assembly_get_image","pointer",["pointer"]),imgName:nf("il2cpp_image_get_name","pointer",["pointer"]),imgClassCount:nf("il2cpp_image_get_class_count","uint32",["pointer"]),imgClass:nf("il2cpp_image_get_class","pointer",["pointer","uint32"]),clsName:nf("il2cpp_class_get_name","pointer",["pointer"]),clsNs:nf("il2cpp_class_get_namespace","pointer",["pointer"]),clsMeths:nf("il2cpp_class_get_methods","pointer",["pointer","pointer"]),methName:nf("il2cpp_method_get_name","pointer",["pointer"]),methArgc:nf("il2cpp_method_get_param_count","uint32",["pointer"]),methRet:nf("il2cpp_method_get_return_type","pointer",["pointer"]),typeName:nf("il2cpp_type_get_name","pointer",["pointer"])};
var base=Process.getModuleByName(SO).base;
function tn(t){try{return rs(api.typeName(t));}catch(e){return "?";}}
function rva(p){try{return p?"0x"+p.sub(base).toString(16):null;}catch(e){return null;}}
rpc.exports={run:function(){
 var d=api.domainGet(); try{api.attach(d);}catch(e){}
 var sp=Memory.alloc(8); sp.writeUInt(0); var asms=api.asms(d,sp),c=sp.readUInt(),im=null;
 for(var i=0;i<c;i++){var a=asms.add(i*Process.pointerSize).readPointer();var x=api.asmImg(a);if(x&&!x.isNull()&&rs(api.imgName(x))==="Assembly-CSharp.dll"){im=x;break;}}
 if(!im)return "no img";
 var out=[]; var cc=api.imgClassCount(im);
 for(var ci=0;ci<cc;ci++){
  var k=api.imgClass(im,ci); if(!k||k.isNull())continue;
  var cn=rs(api.clsName(k)), ns=rs(api.clsNs(k)); var full=(ns?ns+".":"")+cn;
  if(/^(Kengo\.(S_|C_|E_)|Boson\.)/.test(full)) continue;
  var mi=Memory.alloc(Process.pointerSize); mi.writePointer(ptr(0)); var m,n=0;
  while((m=api.clsMeths(k,mi))&&!m.isNull()&&n<800){
   n++;
   var mn=rs(api.methName(m));
   if(/Gold|Gem|Currency|Money|Coin|Consume|Spend|HasEnough|IsEnough|Enough.*(Gold|Gem|Currency)|Check.*(Gold|Gem|Currency)|Use.*(Gold|Gem|Currency)|Add.*(Gold|Gem|Currency)|Buy.*(Gold|Gem)|Exchange.*(Gem|Gold)/i.test(mn)){
     out.push({cls:full,name:mn,argc:api.methArgc(m),ret:tn(api.methRet(m)),rva:rva(m.readPointer())});
   }
  }
 }
 return out;
}};
})();
