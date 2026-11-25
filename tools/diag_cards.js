(function(){
var SO="libil2cpp.so";
function nf(k,r,a){var p=Module.findExportByName(SO,k);return p?new NativeFunction(p,r,a):null;}
function rs(p){try{return (!p||p.isNull())?"":(Memory.readUtf8String(p)||"");}catch(e){return "";}}
function mstr(s){return Memory.allocUtf8String(s);}
function istr(s){try{if(!s||s.isNull())return "";var n=s.add(0x10).readInt();if(n<0||n>200)return "?";return s.add(0x14).readUtf16String(n);}catch(e){return "?";}}
var api={domainGet:nf("il2cpp_domain_get","pointer",[]),attach:nf("il2cpp_thread_attach","pointer",["pointer"]),asms:nf("il2cpp_domain_get_assemblies","pointer",["pointer","pointer"]),asmImg:nf("il2cpp_assembly_get_image","pointer",["pointer"]),imgName:nf("il2cpp_image_get_name","pointer",["pointer"]),clsFromName:nf("il2cpp_class_from_name","pointer",["pointer","pointer","pointer"]),clsInit:nf("il2cpp_class_init","void",["pointer"]),clsFields:nf("il2cpp_class_get_fields","pointer",["pointer","pointer"]),fldName:nf("il2cpp_field_get_name","pointer",["pointer"]),fldOff:nf("il2cpp_field_get_offset","int",["pointer"]),methFromName:nf("il2cpp_class_get_method_from_name","pointer",["pointer","pointer","int"]),classGetType:nf("il2cpp_class_get_type","pointer",["pointer"]),typeGetObject:nf("il2cpp_type_get_object","pointer",["pointer"])};
var IMGS={};
function allImages(){var d=api.domainGet();try{api.attach(d);}catch(e){}var sp=Memory.alloc(8);sp.writeUInt(0);var asms=api.asms(d,sp),c=sp.readUInt();for(var i=0;i<c;i++){var a=asms.add(i*Process.pointerSize).readPointer();var im=api.asmImg(a);if(im&&!im.isNull()){var n=rs(api.imgName(im));IMGS[n]=im;}}}
function img(n){if(IMGS[n])return IMGS[n];allImages();return IMGS[n];}
function cls(p,ns,n){if(!p)return null;var k=api.clsFromName(p,mstr(ns),mstr(n));if(!k||k.isNull())return null;try{api.clsInit(k);}catch(e){}return k;}
function ma(k,n,a){try{var mi=api.methFromName(k,mstr(n),a);if(!mi||mi.isNull())return null;var fp=mi.readPointer();return (fp&&!fp.isNull())?fp:null;}catch(e){return null;}}
function fo(k,n){try{var it=Memory.alloc(Process.pointerSize);it.writePointer(ptr(0));var f;while((f=api.clsFields(k,it))&&!f.isNull()){if(rs(api.fldName(f))===n)return f;}}catch(e){}return null;}
var imgCS=img("Assembly-CSharp.dll");
var popupCls=cls(imgCS,"Kengo","AbilitySelectPopupUI");
var upd=popupCls?ma(popupCls,"Update",0):null;
var core=img("UnityEngine.CoreModule.dll");
var C=cls(core,"UnityEngine","Component"),G=cls(core,"UnityEngine","GameObject"),T=cls(core,"UnityEngine","Transform"),O=cls(core,"UnityEngine","Object");
var fGo=ma(C,"get_gameObject",0),fTr=ma(C,"get_transform",0),fCc=ma(T,"get_childCount",0),fCh=ma(T,"GetChild",1),fNm=ma(O,"get_name",0),fGc=ma(G,"GetComponent",1),fAS=ma(G,"get_activeSelf",0),fAH=ma(G,"get_activeInHierarchy",0);
var wbCls=cls(imgCS,"Wine","WineButton"),tWB=wbCls?api.typeGetObject(api.classGetType(wbCls)):null;
var NF={};
try{if(fGo)NF.go=new NativeFunction(fGo,"pointer",["pointer"]);}catch(e){}
try{if(fTr)NF.tr=new NativeFunction(fTr,"pointer",["pointer"]);}catch(e){}
try{if(fCc)NF.cc=new NativeFunction(fCc,"int",["pointer"]);}catch(e){}
try{if(fCh)NF.ch=new NativeFunction(fCh,"pointer",["pointer","int"]);}catch(e){}
try{if(fNm)NF.nm=new NativeFunction(fNm,"pointer",["pointer"]);}catch(e){}
try{if(fGc)NF.gc=new NativeFunction(fGc,"pointer",["pointer","pointer"]);}catch(e){}
try{if(fAS)NF.as=new NativeFunction(fAS,"int",["pointer"]);}catch(e){}
try{if(fAH)NF.ah=new NativeFunction(fAH,"int",["pointer"]);}catch(e){}
var POPUP=null,SEEN=null,CARDS=[];
function comp(go,t){if(!t||!go||go.isNull()||!NF.gc)return null;try{var c=NF.gc(go,t);return (c&&!c.isNull())?c:null;}catch(e){return null;}}
function walk(tr,d,parent,b){if(!tr||tr.isNull()||d>6||b.n<=0)return;b.n--;try{var go=NF.go(tr),nm=istr(NF.nm(go)),wb=comp(go,tWB);
if(wb){var ui=null;try{ui=wb.add(0x88).readPointer();}catch(e){}
CARDS.push({parent:parent,name:nm,self:NF.as?NF.as(go):-1,inH:NF.ah?NF.ah(go):-1,wb:wb.toString(),ui:(ui&&!ui.isNull())?ui.toString():null});}
var cc=NF.cc(tr);for(var i=0;i<cc&&b.n>0;i++)walk(NF.ch(tr,i),d+1,nm,b);}catch(e){}}
if(upd){Interceptor.attach(upd,{onEnter:function(a){POPUP=a[0];if(SEEN!==POPUP.toString()){SEEN=POPUP.toString();CARDS=[];try{walk(NF.tr(POPUP),0,"",{n:400});}catch(e){}}}});}
rpc.exports={report:function(){return {n:CARDS.length,cards:CARDS};}};
})();
