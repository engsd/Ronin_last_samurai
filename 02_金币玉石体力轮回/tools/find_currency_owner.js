(function(){
var SO="libil2cpp.so";
function nf(k,r,a){var p=Module.findExportByName(SO,k);return p?new NativeFunction(p,r,a):null;}
function rs(p){try{return (!p||p.isNull())?"":(Memory.readUtf8String(p)||"");}catch(e){return "";}}
function mstr(s){return Memory.allocUtf8String(s);}
var api={
 domainGet:nf("il2cpp_domain_get","pointer",[]),attach:nf("il2cpp_thread_attach","pointer",["pointer"]),
 asms:nf("il2cpp_domain_get_assemblies","pointer",["pointer","pointer"]),asmImg:nf("il2cpp_assembly_get_image","pointer",["pointer"]),
 imgName:nf("il2cpp_image_get_name","pointer",["pointer"]),clsFromName:nf("il2cpp_class_from_name","pointer",["pointer","pointer","pointer"]),
 clsFields:nf("il2cpp_class_get_fields","pointer",["pointer","pointer"]),clsMeths:nf("il2cpp_class_get_methods","pointer",["pointer","pointer"]),
 fldName:nf("il2cpp_field_get_name","pointer",["pointer"]),fldOff:nf("il2cpp_field_get_offset","int",["pointer"]),
 fldType:nf("il2cpp_field_get_type","pointer",["pointer"]),fldFlags:nf("il2cpp_field_get_flags","uint32",["pointer"]),
 methName:nf("il2cpp_method_get_name","pointer",["pointer"]),methArgc:nf("il2cpp_method_get_param_count","uint32",["pointer"]),
 methRet:nf("il2cpp_method_get_return_type","pointer",["pointer"]),typeName:nf("il2cpp_type_get_name","pointer",["pointer"]),
 imgClassCount:nf("il2cpp_image_get_class_count","uint32",["pointer"]),imgClass:nf("il2cpp_image_get_class","pointer",["pointer","uint32"]),
 clsName:nf("il2cpp_class_get_name","pointer",["pointer"]),clsNs:nf("il2cpp_class_get_namespace","pointer",["pointer"])
};
function imgByName(n){var d=api.domainGet();try{api.attach(d);}catch(e){}var sp=Memory.alloc(8);sp.writeUInt(0);var asms=api.asms(d,sp),c=sp.readUInt();for(var i=0;i<c;i++){var a=asms.add(i*Process.pointerSize).readPointer();var im=api.asmImg(a);if(im&&!im.isNull()){if(rs(api.imgName(im))===n)return im;}}return null;}
function tn(t){try{return rs(api.typeName(t));}catch(e){return "?";}}
function run(){
 var img=imgByName("Assembly-CSharp.dll"); if(!img) return "no img";
 var out=[];
 var cc=api.imgClassCount(img);
 for(var i=0;i<cc;i++){
  var k=api.imgClass(img,i); if(!k||k.isNull())continue;
  var cn=rs(api.clsName(k)), ns=rs(api.clsNs(k)); var full=(ns?ns+".":"")+cn;
  // fields of type Account/Inventory, or static singleton-looking
  var it=Memory.alloc(Process.pointerSize); it.writePointer(ptr(0)); var f;
  while((f=api.clsFields(k,it))&&!f.isNull()){
    var fn=rs(api.fldName(f)), ft=tn(api.fldType(f)), off=api.fldOff(f);
    var fl=api.fldFlags?api.fldFlags(f):0;
    if((ft==="Kengo.Account"||ft==="Kengo.Inventory") && !/^(Kengo\.(S_|C_|E_)|Boson\.)/.test(full)){
      out.push({kind:"field",owner:full,name:fn,type:ft,off:off,staticf:!!(fl&0x10)});
    } else if(/^(Instance|mInstance|s_Instance|Current|mCurrent|s_Current)$/.test(fn) && /Account|UserData|GameData|Data|Manager|Session/.test(ft)){
      out.push({kind:"field",owner:full,name:fn,type:ft,off:off,staticf:!!(fl&0x10)});
    }
  }
  // methods returning Account or named get_Instance/get_Account
  var mi=Memory.alloc(Process.pointerSize); mi.writePointer(ptr(0)); var m;
  while((m=api.clsMeths(k,mi))&&!m.isNull()){
    var mn=rs(api.methName(m)); var rt=tn(api.methRet(m)); var ac=api.methArgc(m);
    if(rt==="Kengo.Account" && !/^(Kengo\.(S_|C_|E_)|Boson\.)/.test(full) && (mn==="get_Instance"||mn==="get_Current"||mn==="get_Account"||mn==="get_Data"||/^Get/.test(mn))){
      out.push({kind:"method",owner:full,name:mn,ret:rt,argc:ac});
    }
  }
 }
 return out;
}
rpc.exports={run:run};
})();
