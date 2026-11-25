(function(){
var SO="libil2cpp.so";
function nf(k,r,a){var p=Module.findExportByName(SO,k);return p?new NativeFunction(p,r,a):null;}
function rs(p){try{return (!p||p.isNull())?"":(Memory.readUtf8String(p)||"");}catch(e){return "";}}
function mstr(s){return Memory.allocUtf8String(s);}
var api={domainGet:nf("il2cpp_domain_get","pointer",[]),attach:nf("il2cpp_thread_attach","pointer",["pointer"]),asms:nf("il2cpp_domain_get_assemblies","pointer",["pointer","pointer"]),asmImg:nf("il2cpp_assembly_get_image","pointer",["pointer"]),imgName:nf("il2cpp_image_get_name","pointer",["pointer"]),clsFromName:nf("il2cpp_class_from_name","pointer",["pointer","pointer","pointer"]),clsFields:nf("il2cpp_class_get_fields","pointer",["pointer","pointer"]),fldName:nf("il2cpp_field_get_name","pointer",["pointer"]),fldOff:nf("il2cpp_field_get_offset","int",["pointer"]),methFromName:nf("il2cpp_class_get_method_from_name","pointer",["pointer","pointer","int"]),staticGet:nf("il2cpp_field_static_get_value","void",["pointer","pointer"]),clsMeths:nf("il2cpp_class_get_methods","pointer",["pointer","pointer"]),methName:nf("il2cpp_method_get_name","pointer",["pointer"]),methArgc:nf("il2cpp_method_get_param_count","uint32",["pointer"]),methRet:nf("il2cpp_method_get_return_type","pointer",["pointer"]),typeName:nf("il2cpp_type_get_name","pointer",["pointer"]),clsName:nf("il2cpp_class_get_name","pointer",["pointer"]),clsNs:nf("il2cpp_class_get_namespace","pointer",["pointer"])};
var base=Process.getModuleByName(SO).base;
function img(n){var d=api.domainGet();try{api.attach(d);}catch(e){}var sp=Memory.alloc(8);sp.writeUInt(0);var asms=api.asms(d,sp),c=sp.readUInt();for(var i=0;i<c;i++){var a=asms.add(i*Process.pointerSize).readPointer();var im=api.asmImg(a);if(im&&!im.isNull()&&rs(api.imgName(im))===n)return im;}return null;}
function maddr(k,n,a){var mi=api.methFromName(k,mstr(n),a);return mi&&!mi.isNull()?mi.readPointer():null;}
function rva(p){try{return p?"0x"+p.sub(base).toString(16):null;}catch(e){return null;}}
rpc.exports={run:function(){
 var im=img("Assembly-CSharp.dll"); var d=api.domainGet(); try{api.attach(d);}catch(e){}
 var K=api.clsFromName(im,mstr("Kengo"),mstr("Kengo"));
 var f=null,off=-1,it=Memory.alloc(Process.pointerSize); it.writePointer(ptr(0));
 while((f=api.clsFields(K,it))&&!f.isNull()){ if(rs(api.fldName(f))==="Account"){off=api.fldOff(f);break;} }
 var buf=Memory.alloc(8); buf.writePointer(ptr(0)); api.staticGet(f,buf); var acc=buf.readPointer();
 var A=api.clsFromName(im,mstr("Kengo"),mstr("Account"));
 var sw=acc.add(544).readPointer();
 var C=api.clsFromName(im,mstr("Kengo"),mstr("CryptInt"));
 var gGet=maddr(C,"Get",1), gSet=maddr(C,"Set",2), gAdd=maddr(C,"Add",2);
 var gGold=maddr(A,"get_TotalGold",0), gGem=maddr(A,"get_TotalGem",0);
 var gOnPay=maddr(A,"OnPurchaseSuccess",2), gOnFree=maddr(A,"OnPurchaseFreeSuccess",2);
 var SP=api.clsFromName(im,mstr("Kengo"),mstr("ShopPurchase"));
 var spProc=maddr(SP,"ProcessPurchaseResult",3), spOn=maddr(SP,"OnPurchaseSuccess",2), spOnFree=maddr(SP,"OnPurchaseFreeSuccess",2), spFree=maddr(SP,"PurchaseFree",2), spFake=maddr(SP,"UseFakeStore",0);
 var CR=api.clsFromName(im,mstr("Kengo"),mstr("CurrencyRewardsHelper"));
 var crAdd=maddr(CR,"Add",2);
 var dGold=null,dGem=null;
 try{ dGold=new NativeFunction(gGet,"int",["pointer","pointer"])(acc.add(72),sw); }catch(e){ dGold="ERR:"+e; }
 try{ dGem =new NativeFunction(gGet,"int",["pointer","pointer"])(acc.add(76),sw); }catch(e){ dGem="ERR:"+e; }
 return {account:acc.toString(), gold:dGold, gem:dGem,
  rva:{get_TotalGold:rva(gGold),get_TotalGem:rva(gGem),CryptInt_Get:rva(gGet),CryptInt_Set:rva(gSet),CryptInt_Add:rva(gAdd),
       Account_OnPurchaseSuccess:rva(gOnPay),Account_OnPurchaseFreeSuccess:rva(gOnFree),
       ShopPurchase_ProcessPurchaseResult:rva(spProc),ShopPurchase_OnPurchaseSuccess:rva(spOn),ShopPurchase_OnPurchaseFreeSuccess:rva(spOnFree),ShopPurchase_PurchaseFree:rva(spFree),ShopPurchase_UseFakeStore:rva(spFake),
       CurrencyRewardsHelper_Add:rva(crAdd)}};
}};
})();
