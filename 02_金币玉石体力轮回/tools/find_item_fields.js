(function(){
var SO="libil2cpp.so";
function nf(k,r,a){var p=Module.findExportByName(SO,k);return p?new NativeFunction(p,r,a):null;}
function rs(p){try{return (!p||p.isNull())?"":(Memory.readUtf8String(p)||"");}catch(e){return "";}}
var api={domainGet:nf("il2cpp_domain_get","pointer",[]),attach:nf("il2cpp_thread_attach","pointer",["pointer"]),asms:nf("il2cpp_domain_get_assemblies","pointer",["pointer","pointer"]),asmImg:nf("il2cpp_assembly_get_image","pointer",["pointer"]),imgName:nf("il2cpp_image_get_name","pointer",["pointer"]),imgClassCount:nf("il2cpp_image_get_class_count","uint32",["pointer"]),imgClass:nf("il2cpp_image_get_class","pointer",["pointer","uint32"]),clsName:nf("il2cpp_class_get_name","pointer",["pointer"]),clsNs:nf("il2cpp_class_get_namespace","pointer",["pointer"]),clsFields:nf("il2cpp_class_get_fields","pointer",["pointer","pointer"]),fldName:nf("il2cpp_field_get_name","pointer",["pointer"]),fldOff:nf("il2cpp_field_get_offset","int",["pointer"]),fldType:nf("il2cpp_field_get_type","pointer",["pointer"]),fldFlags:nf("il2cpp_field_get_flags","uint32",["pointer"]),typeName:nf("il2cpp_type_get_name","pointer",["pointer"])};
function tn(t){try{return rs(api.typeName(t));}catch(e){return "?";}}
rpc.exports={run:function(){
 var d=api.domainGet();try{api.attach(d);}catch(e){}
 var sp=Memory.alloc(8);sp.writeUInt(0);var asms=api.asms(d,sp),c=sp.readUInt(),im=null;
 for(var i=0;i<c;i++){var a=asms.add(i*Process.pointerSize).readPointer();var x=api.asmImg(a);if(x&&!x.isNull()&&rs(api.imgName(x))==="Assembly-CSharp.dll"){im=x;break;}}
 if(!im)return "no img";
 var out=[];var cc=api.imgClassCount(im);
 var re=/Rice|Onigiri|Meal|Food|Bento|Ball|Stamina|Rinne|Reincarnation|Samsara|Rebirth|Cycle|Record|Soul|Stone|Ticket|Scroll|ItemCount|GoodsCount|Count/i;
 for(var ci=0;ci<cc;ci++){
  var k=api.imgClass(im,ci);if(!k||k.isNull())continue;
  var cn=rs(api.clsName(k)),ns=rs(api.clsNs(k));var full=(ns?ns+".":"")+cn;
  if(/^(Kengo\.(S_|C_|E_)|Boson\.)/.test(full))continue;
  var it=Memory.alloc(Process.pointerSize);it.writePointer(ptr(0));var f;
  while((f=api.clsFields(k,it))&&!f.isNull()){
    var fn=rs(api.fldName(f)),ft=tn(api.fldType(f)),off=api.fldOff(f);
    var fl=api.fldFlags?api.fldFlags(f):0;
    if(re.test(fn) || /Item|Goods|Currency|Stamina|Cycle|Record|Rice|Onigiri|Rinne|Reincarnation|Samsara/i.test(ft)){
      out.push({cls:full,name:fn,type:ft,off:off,staticf:!!(fl&0x10)});
    }
  }
 }
 return out;
}};
})();
