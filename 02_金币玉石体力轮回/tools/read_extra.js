(function(){
var SO="libil2cpp.so";
function nf(k,r,a){var p=Module.findExportByName(SO,k);return p?new NativeFunction(p,r,a):null;}
function rs(p){try{return (!p||p.isNull())?"":(Memory.readUtf8String(p)||"");}catch(e){return "";}}
function mstr(s){return Memory.allocUtf8String(s);}
var api={domainGet:nf("il2cpp_domain_get","pointer",[]),attach:nf("il2cpp_thread_attach","pointer",["pointer"]),asms:nf("il2cpp_domain_get_assemblies","pointer",["pointer","pointer"]),asmImg:nf("il2cpp_assembly_get_image","pointer",["pointer"]),imgName:nf("il2cpp_image_get_name","pointer",["pointer"]),clsFromName:nf("il2cpp_class_from_name","pointer",["pointer","pointer","pointer"]),clsFields:nf("il2cpp_class_get_fields","pointer",["pointer","pointer"]),fldName:nf("il2cpp_field_get_name","pointer",["pointer"]),fldOff:nf("il2cpp_field_get_offset","int",["pointer"]),methFromName:nf("il2cpp_class_get_method_from_name","pointer",["pointer","pointer","int"]),staticGet:nf("il2cpp_field_static_get_value","void",["pointer","pointer"]),clsName:nf("il2cpp_class_get_name","pointer",["pointer"]),clsNs:nf("il2cpp_class_get_namespace","pointer",["pointer"])};
function img(n){var d=api.domainGet();try{api.attach(d);}catch(e){}var sp=Memory.alloc(8);sp.writeUInt(0);var asms=api.asms(d,sp),c=sp.readUInt();for(var i=0;i<c;i++){var a=asms.add(i*Process.pointerSize).readPointer();var im=api.asmImg(a);if(im&&!im.isNull()&&rs(api.imgName(im))===n)return im;}return null;}
function maddr(k,n,a){var mi=api.methFromName(k,mstr(n),a);return mi&&!mi.isNull()?mi.readPointer():null;}
function iarr(p){try{if(!p||p.isNull())return null;var len=p.add(0x18).readInt();var out=[];for(var i=0;i<len&&i<32;i++)out.push(p.add(0x20+i*4).readInt());return {len:len,data:out};}catch(e){return "ERR";}}
rpc.exports={run:function(){
 var im=img("Assembly-CSharp.dll");var d=api.domainGet();try{api.attach(d);}catch(e){}
 var K=api.clsFromName(im,mstr("Kengo"),mstr("Kengo"));
 var f=null,off=-1,it=Memory.alloc(Process.pointerSize);it.writePointer(ptr(0));
 while((f=api.clsFields(K,it))&&!f.isNull()){if(rs(api.fldName(f))==="Account"){off=api.fldOff(f);break;}}
 var buf=Memory.alloc(8);buf.writePointer(ptr(0));api.staticGet(f,buf);var acc=buf.readPointer();
 var SI=api.clsFromName(im,mstr("Kengo"),mstr("StaminaInfo"));
 var gsc=maddr(SI,"GetStaminaCount",1);
 var stamCount=null;try{stamCount=new NativeFunction(gsc,"int",["pointer","pointer"])(acc.add(112),acc);}catch(e){stamCount="ERR:"+e;}
 var stamOver=acc.add(112).add(20).readInt();
 var cp=acc.add(504).readPointer();
 var cpPoints=cp&&!cp.isNull()?cp.add(16).readInt():null;
 var cpMaxQ=null;var CP=api.clsFromName(im,mstr("Kengo"),mstr("CyclePass"));var gmq=maddr(CP,"GetMaxQuestPoint",0);
 if(cp&&!cp.isNull()&&gmq){try{cpMaxQ=new NativeFunction(gmq,"int",["pointer"])(cp);}catch(e){cpMaxQ="ERR";}}
 var inv=acc.add(120).readPointer();
 return {account:acc.toString(),
   stamina:{GetStaminaCount:stamCount, OverCount:stamOver, ChargeStartSec:acc.add(112).add(16).readInt()},
   cyclePass:{ptr:cp?cp.toString():null, Points:cpPoints, MaxQuestPoint:cpMaxQ, CurrentRewardChapter: cp&&!cp.isNull()?cp.add(48).readInt():null},
   inventory:{ptr:inv?inv.toString():null, Materials:iarr(inv?inv.add(72).readPointer():null), DarkStone:inv?inv.add(128).readInt():null, InfBattleTicket:inv?inv.add(136).readInt():null, InfBattleSeal:inv?inv.add(140).readInt():null, ResurrectScroll:inv?inv.add(80).readInt():null, OptionResetScroll:inv?inv.add(96).readInt():null, BoxTickets:iarr(inv?inv.add(88).readPointer():null)}
 };
}};
})();
