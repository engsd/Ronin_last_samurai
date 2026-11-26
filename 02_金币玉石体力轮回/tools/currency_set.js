(function(){
var SO="libil2cpp.so";
function nf(k,r,a){var p=Module.findExportByName(SO,k);return p?new NativeFunction(p,r,a):null;}
function rs(p){try{return (!p||p.isNull())?"":(Memory.readUtf8String(p)||"");}catch(e){return "";}}
function mstr(s){return Memory.allocUtf8String(s);}
var api={domainGet:nf("il2cpp_domain_get","pointer",[]),attach:nf("il2cpp_thread_attach","pointer",["pointer"]),asms:nf("il2cpp_domain_get_assemblies","pointer",["pointer","pointer"]),asmImg:nf("il2cpp_assembly_get_image","pointer",["pointer"]),imgName:nf("il2cpp_image_get_name","pointer",["pointer"]),clsFromName:nf("il2cpp_class_from_name","pointer",["pointer","pointer","pointer"]),clsFields:nf("il2cpp_class_get_fields","pointer",["pointer","pointer"]),fldName:nf("il2cpp_field_get_name","pointer",["pointer"]),fldOff:nf("il2cpp_field_get_offset","int",["pointer"]),methFromName:nf("il2cpp_class_get_method_from_name","pointer",["pointer","pointer","int"]),staticGet:nf("il2cpp_field_static_get_value","void",["pointer","pointer"]),clsMeths:nf("il2cpp_class_get_methods","pointer",["pointer","pointer"]),methName:nf("il2cpp_method_get_name","pointer",["pointer"]),methArgc:nf("il2cpp_method_get_param_count","uint32",["pointer"]),methParam:nf("il2cpp_method_get_param","pointer",["pointer","uint32"]),methRet:nf("il2cpp_method_get_return_type","pointer",["pointer"]),typeName:nf("il2cpp_type_get_name","pointer",["pointer"]),clsName:nf("il2cpp_class_get_name","pointer",["pointer"]),clsNs:nf("il2cpp_class_get_namespace","pointer",["pointer"]),objClass:nf("il2cpp_object_get_class","pointer",["pointer"]),imgClassCount:nf("il2cpp_image_get_class_count","uint32",["pointer"]),imgClass:nf("il2cpp_image_get_class","pointer",["pointer","uint32"])};
var base=Process.getModuleByName(SO).base;
function img(n){var d=api.domainGet();try{api.attach(d);}catch(e){}var sp=Memory.alloc(8);sp.writeUInt(0);var asms=api.asms(d,sp),c=sp.readUInt();for(var i=0;i<c;i++){var a=asms.add(i*Process.pointerSize).readPointer();var im=api.asmImg(a);if(im&&!im.isNull()&&rs(api.imgName(im))===n)return im;}return null;}
function maddr(k,n,a){var mi=api.methFromName(k,mstr(n),a);return mi&&!mi.isNull()?mi.readPointer():null;}
function foff(k,n){var it=Memory.alloc(Process.pointerSize);it.writePointer(ptr(0));var f;while((f=api.clsFields(k,it))&&!f.isNull()){if(rs(api.fldName(f))===n)return {field:f,off:api.fldOff(f)};}return null;}
var R={};
var pending=null, last=null, lock=null, lastMaint=0, shownGold=null, shownGem=null, fakeGain=0, fakePrice=0;

function resolve(){
 var im=img("Assembly-CSharp.dll"); if(!im)return false;
 var K=api.clsFromName(im,mstr("Kengo"),mstr("Kengo"));
 var A=api.clsFromName(im,mstr("Kengo"),mstr("Account"));
 var C=api.clsFromName(im,mstr("Kengo"),mstr("CryptInt"));
 var I=api.clsFromName(im,mstr("Kengo"),mstr("Inventory"));
 var S=api.clsFromName(im,mstr("Kengo"),mstr("StaminaInfo"));
 var LM=api.clsFromName(im,mstr("LmgLib"),mstr("LUILayerManager"));
 R.accField=foff(K,"Account"); R.cryptSet=maddr(C,"Set",2);
 R.getGold=maddr(A,"get_TotalGold",0); R.getGem=maddr(A,"get_TotalGem",0);
 R.cryptGold=foff(A,"CryptGold").off; R.cryptGem=foff(A,"CryptGem").off; R.swz=foff(A,"mSwizzler").off;
 R.inv=foff(A,"Inventory").off; R.stam=foff(A,"Stamina").off;
 R.res=foff(I,"ResurrectScroll").off; R.over=foff(S,"OverCount").off;
 R.stamGet=maddr(S,"GetStaminaCount",1);
 var GS=api.clsFromName(im,mstr("Kengo"),mstr("GoldAndGemShopTab"));
 R.buyGold=GS?maddr(GS,"BuyGold",1):null; R.buyGoldErr=GS?maddr(GS,"OnBuyGoldError",2):null; R.cryptAdd=maddr(C,"Add",2);
 R.lmTop=maddr(LM,"get_TopLayer",0);
 var LUI=api.clsFromName(im,mstr("Kengo"),mstr("LobbyUI"));
 R.lobbyGold=LUI?maddr(LUI,"SetGoldValue",1):null; R.lobbyGem=LUI?maddr(LUI,"SetGemValue",1):null;
 var lmUpd=maddr(LM,"Update",0);
 if(R.buyGold){ Interceptor.attach(R.buyGold,{onEnter:function(a){try{var g=a[1];if(g&&!g.isNull()){fakeGain=g.add(24).readInt()+g.add(28).readInt();fakePrice=g.add(40).readInt();send({type:"fake_capture",gain:fakeGain,price:fakePrice});}}catch(e){}}}); }
 if(R.buyGoldErr&&R.cryptAdd){ var cb=new NativeCallback(function(self,code,ctx){try{if(fakeGain>0){var acc=readAccount();if(acc&&!acc.isNull()){var sw=acc.add(R.swz).readPointer();new NativeFunction(R.cryptAdd,"void",["pointer","pointer","int"])(acc.add(R.cryptGold),sw,fakeGain);last=readState(acc);send({type:"fake_done",gain:fakeGain,price:fakePrice,code:code});fakeGain=0;}}}catch(e){send({type:"fake_err",err:""+e});}},'void',['pointer','int','pointer']); Interceptor.replace(R.buyGoldErr,cb); }
 if(lmUpd){ Interceptor.attach(lmUpd,{onEnter:function(a){ if(pending){var p=pending;pending=null;execute(p);} else if(lock){var n=Date.now();if(n-lastMaint>200){lastMaint=n;maintain(a[0]);}} }}); }
 return !!(R.accField&&R.cryptSet&&R.getGold&&R.getGem&&lmUpd);
}
function readAccount(){ var b=Memory.alloc(8); b.writePointer(ptr(0)); api.staticGet(R.accField.field,b); return b.readPointer(); }
function readState(acc){
 var sw=acc.add(R.swz).readPointer();
 var g=new NativeFunction(R.getGold,"int",["pointer"])(acc);
 var e=new NativeFunction(R.getGem,"int",["pointer"])(acc);
 var inv=acc.add(R.inv).readPointer();
 var res=inv&&!inv.isNull()?inv.add(R.res).readInt():null;
 var st=acc.add(R.stam).readPointer();
 var stc=st&&!st.isNull()?new NativeFunction(R.stamGet,"int",["pointer","pointer"])(st,acc):null;
 return {account:acc.toString(),gold:g,gem:e,resurrect:res,stamina:stc,swizzler:sw?sw.toString():null};
}

function maintain(lm){
 var acc=readAccount(); if(!acc||acc.isNull())return;
 var sw=acc.add(R.swz).readPointer();
 var set=new NativeFunction(R.cryptSet,"void",["pointer","pointer","int"]);
 try{ var g=new NativeFunction(R.getGold,"int",["pointer"])(acc); if(g!==lock.gold) set(acc.add(R.cryptGold),sw,lock.gold); }catch(e){}
 try{ var e=new NativeFunction(R.getGem,"int",["pointer"])(acc); if(e!==lock.gem) set(acc.add(R.cryptGem),sw,lock.gem); }catch(e){}
 try{ var inv=acc.add(R.inv).readPointer(); if(inv&&!inv.isNull()&&inv.add(R.res).readInt()!==lock.resurrect) inv.add(R.res).writeInt(lock.resurrect); }catch(e){}
 try{ var st=acc.add(R.stam).readPointer(); if(st&&!st.isNull()&&st.add(R.over).readInt()!==lock.stamina) st.add(R.over).writeInt(lock.stamina); }catch(e){}
 last=readState(acc);
 try{
  if(lm && R.lmTop && R.lobbyGold){
   var top=new NativeFunction(R.lmTop,"pointer",["pointer"])(lm);
   if(top&&!top.isNull()){var k=api.objClass?api.objClass(top):null;var cn=k?rs(api.clsName(k)):"";if(cn==="LobbyUI"){
    if(shownGold!==lock.gold){new NativeFunction(R.lobbyGold,"void",["pointer","int"])(top,lock.gold);shownGold=lock.gold;}
    if(shownGem!==lock.gem){new NativeFunction(R.lobbyGem,"void",["pointer","int"])(top,lock.gem);shownGem=lock.gem;}
   }}
  }
 }catch(e){}
}

function execute(p){
 var acc=readAccount();
 if(!acc||acc.isNull()){ last={err:"Account null"}; return; }
 var sw=acc.add(R.swz).readPointer();
 var set=new NativeFunction(R.cryptSet,"void",["pointer","pointer","int"]);
 if(p.gold!==undefined) set(acc.add(R.cryptGold),sw,p.gold);
 if(p.gem!==undefined) set(acc.add(R.cryptGem),sw,p.gem);
 if(p.resurrect!==undefined){ var inv=acc.add(R.inv).readPointer(); if(inv&&!inv.isNull()) inv.add(R.res).writeInt(p.resurrect); }
 if(p.stamina!==undefined){ var st=acc.add(R.stam).readPointer(); if(st&&!st.isNull()) st.add(R.over).writeInt(p.stamina); }
 last=readState(acc);
 try{
  if(lm && R.lmTop && R.lobbyGold){
   var top=new NativeFunction(R.lmTop,"pointer",["pointer"])(lm);
   if(top&&!top.isNull()){var k=api.objClass?api.objClass(top):null;var cn=k?rs(api.clsName(k)):"";if(cn==="LobbyUI"){
    if(shownGold!==lock.gold){new NativeFunction(R.lobbyGold,"void",["pointer","int"])(top,lock.gold);shownGold=lock.gold;}
    if(shownGem!==lock.gem){new NativeFunction(R.lobbyGem,"void",["pointer","int"])(top,lock.gem);shownGem=lock.gem;}
   }}
  }
 }catch(e){}
}
resolve();
rpc.exports={
 setAll:function(g,e,r,s){ pending={gold:g,gem:e,resurrect:r,stamina:s}; return "queued"; },
 lockAll:function(g,e,r,s){ lock={gold:g,gem:e,resurrect:r,stamina:s}; pending={gold:g,gem:e,resurrect:r,stamina:s}; lastMaint=0; return "locked"; },
 unlock:function(){ lock=null; return "unlocked"; },
 setCurrency:function(g,e){ pending={gold:g,gem:e}; return "queued"; },
 get:function(){ return last; },
 read:function(){ var d=api.domainGet();try{api.attach(d);}catch(e){} var acc=readAccount(); return acc&&!acc.isNull()?readState(acc):{err:"no account"}; },
 scan:function(){
  var im=img("Assembly-CSharp.dll");var out=[];var cc=api.imgClassCount(im);
  for(var ci=0;ci<cc;ci++){
   var k=api.imgClass(im,ci);if(!k||k.isNull())continue;
   var cn=rs(api.clsName(k)),ns=rs(api.clsNs(k));var full=(ns?ns+".":"")+cn;
   if(/^(Kengo\.(S_|C_|E_)|Boson\.)/.test(full))continue;
   var mi=Memory.alloc(Process.pointerSize);mi.writePointer(ptr(0));var m,n=0;
   while((m=api.clsMeths(k,mi))&&!m.isNull()&&n<800){
    n++;var mn=rs(api.methName(m));var ac=api.methArgc(m);var hit=false;
    for(var pi=0;pi<ac;pi++){var pt=rs(api.typeName(api.methParam(m,pi)));if(pt==="Kengo.Account"){hit=true;break;}}
    if(hit||/^(set_Account|SetAccount|SyncAccount|UpdateData|ApplyAccount|ReplaceAccount)$/.test(mn)){
      out.push({cls:full,name:mn,argc:ac,ret:rs(api.typeName(api.methRet(m))),rva:"0x"+m.readPointer().sub(base).toString(16)});
    }
   }
  }
  return out;
 },
 fake:function(){
  var a=base.add(0x1ffe448),o=[];for(var i=0;i<6;i++){var ins=Instruction.parse(a);o.push(ins.mnemonic+" "+ins.opStr);a=ins.next;}
  return {class:"Kengo.ShopPurchase",name:"UseFakeStore",rva:"0x1ffe448",ret:"System.Void",argc:0,insns:o,note:o[0]==="ret "||o[0]==="ret"?"首条指令 ret，空实现/不可用开关":"有实现"};
 }
};
})();
