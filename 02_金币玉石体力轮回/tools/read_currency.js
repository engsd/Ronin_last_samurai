(function(){
var SO="libil2cpp.so";
function nf(k,r,a){var p=Module.findExportByName(SO,k);return p?new NativeFunction(p,r,a):null;}
function rs(p){try{return (!p||p.isNull())?"":(Memory.readUtf8String(p)||"");}catch(e){return "";}}
function mstr(s){return Memory.allocUtf8String(s);}
var api={
 domainGet:nf("il2cpp_domain_get","pointer",[]),attach:nf("il2cpp_thread_attach","pointer",["pointer"]),
 asms:nf("il2cpp_domain_get_assemblies","pointer",["pointer","pointer"]),asmImg:nf("il2cpp_assembly_get_image","pointer",["pointer"]),
 imgName:nf("il2cpp_image_get_name","pointer",["pointer"]),clsFromName:nf("il2cpp_class_from_name","pointer",["pointer","pointer","pointer"]),
 clsInit:nf("il2cpp_class_init","void",["pointer"]),clsFields:nf("il2cpp_class_get_fields","pointer",["pointer","pointer"]),
 fldName:nf("il2cpp_field_get_name","pointer",["pointer"]),fldOff:nf("il2cpp_field_get_offset","int",["pointer"]),
 methFromName:nf("il2cpp_class_get_method_from_name","pointer",["pointer","pointer","int"]),
 staticData:nf("il2cpp_class_get_static_field_data","pointer",["pointer"]),
 staticGet:nf("il2cpp_field_static_get_value","void",["pointer","pointer"]),
 clsMeths:nf("il2cpp_class_get_methods","pointer",["pointer","pointer"]),
 methName:nf("il2cpp_method_get_name","pointer",["pointer"]),methArgc:nf("il2cpp_method_get_param_count","uint32",["pointer"]),
 methRet:nf("il2cpp_method_get_return_type","pointer",["pointer"]),typeName:nf("il2cpp_type_get_name","pointer",["pointer"]),
 clsName:nf("il2cpp_class_get_name","pointer",["pointer"]),clsNs:nf("il2cpp_class_get_namespace","pointer",["pointer"])
};
function imgByName(n){var d=api.domainGet();try{api.attach(d);}catch(e){}var sp=Memory.alloc(8);sp.writeUInt(0);var asms=api.asms(d,sp),c=sp.readUInt();for(var i=0;i<c;i++){var a=asms.add(i*Process.pointerSize).readPointer();var im=api.asmImg(a);if(im&&!im.isNull()){if(rs(api.imgName(im))===n)return im;}}return null;}
function ptrAt(p){try{return (!p||p.isNull())?null:p.readPointer();}catch(e){return null;}}
function callInt(fp,self){try{return new NativeFunction(fp,"int",["pointer"])(self);}catch(e){return "ERR:"+e;}}

rpc.exports={
 read:function(){
  var img=imgByName("Assembly-CSharp.dll"); if(!img) return "no img";
  var d=api.domainGet(); try{api.attach(d);}catch(e){}
  var k=api.clsFromName(img,mstr("Kengo"),mstr("Kengo"));
  if(!k||k.isNull()) return "no Kengo.Kengo";
  var it=Memory.alloc(Process.pointerSize); it.writePointer(ptr(0)); var f=null, off=-1;
  while((f=api.clsFields(k,it))&&!f.isNull()){ if(rs(api.fldName(f))==="Account"){ off=api.fldOff(f); break; } }
  if(off<0||!f) return "no Account field";
  var buf=Memory.alloc(8); buf.writePointer(ptr(0));
  api.staticGet(f,buf);
  var account=buf.readPointer();
  if(!account||account.isNull()) return {account:null, off:off, note:"Kengo.Kengo.Account is null (not logged in?)"};
  var accCls=api.clsFromName(img,mstr("Kengo"),mstr("Account"));
  var mg=api.methFromName(accCls,mstr("get_TotalGold"),0);
  var me=api.methFromName(accCls,mstr("get_TotalGem"),0);
  var fpG=mg?mg.readPointer():null, fpE=me?me.readPointer():null;
  var gold=fpG?callInt(fpG,account):"no getter";
  var gem=fpE?callInt(fpE,account):"no getter";
  var rawGold=account.add(72).readInt(), rawGem=account.add(76).readInt();
  var sw=account.add(544).readPointer();
  var inv=account.add(120).readPointer();
  return {account:account.toString(), off:off, gold:gold, gem:gem, rawGold:rawGold, rawGem:rawGem,
          swizzler:sw?sw.toString():null, inventory:inv?inv.toString():null,
          getterGold:fpG?fpG.toString():null, getterGem:fpE?fpE.toString():null};
 },
 methods:function(){
  var img=imgByName("Assembly-CSharp.dll"); var d=api.domainGet(); try{api.attach(d);}catch(e){}
  var out={};
  var names=["Account","Inventory","ShopPurchase","ShopRecorder","CurrencyRewardsHelper"];
  for(var i=0;i<names.length;i++){
    var k=api.clsFromName(img,mstr("Kengo"),mstr(names[i]));
    if(!k||k.isNull()){ out[names[i]]="NOT FOUND"; continue; }
      var arr=[], mi=Memory.alloc(Process.pointerSize); mi.writePointer(ptr(0)); var m,n=0;
    while((m=api.clsMeths(k,mi))&&!m.isNull()&&n<800){
      n++;
      var mn=rs(api.methName(m));
      if(/Gold|Gem|Currency|Money|Coin|Consume|Spend|Use|Add|Check|Has|Enough|Buy|Purchase|Reward|Set|GetItem|ItemCount|Dec|Sub|Remove/i.test(mn)){
        var rt=rs(api.typeName(api.methRet(m)));
        arr.push(mn+"("+api.methArgc(m)+") -> "+rt);
      }
    }
    out[names[i]]=arr;
  }
  return out;
 }
};
})();
