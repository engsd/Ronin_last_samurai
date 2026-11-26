(function(){
var SO="libil2cpp.so";
function nf(k,r,a){var p=Module.findExportByName(SO,k);return p?new NativeFunction(p,r,a):null;}
function rs(p){try{return (!p||p.isNull())?"":(Memory.readUtf8String(p)||"");}catch(e){return "";}}
function mstr(s){return Memory.allocUtf8String(s);}
function istr(s){try{if(!s||s.isNull())return "";var n=s.add(0x10).readInt();if(n<0||n>300)return "?";return s.add(0x14).readUtf16String(n);}catch(e){return "?";}}
var api={domainGet:nf("il2cpp_domain_get","pointer",[]),attach:nf("il2cpp_thread_attach","pointer",["pointer"]),asms:nf("il2cpp_domain_get_assemblies","pointer",["pointer","pointer"]),asmImg:nf("il2cpp_assembly_get_image","pointer",["pointer"]),imgName:nf("il2cpp_image_get_name","pointer",["pointer"]),clsFromName:nf("il2cpp_class_from_name","pointer",["pointer","pointer","pointer"]),clsInit:nf("il2cpp_class_init","void",["pointer"]),methFromName:nf("il2cpp_class_get_method_from_name","pointer",["pointer","pointer","int"]),classGetType:nf("il2cpp_class_get_type","pointer",["pointer"]),typeGetObject:nf("il2cpp_type_get_object","pointer",["pointer"]),objClass:nf("il2cpp_object_get_class","pointer",["pointer"]),clsName:nf("il2cpp_class_get_name","pointer",["pointer"])};
var IMGS={};
function allImages(){var d=api.domainGet();try{api.attach(d);}catch(e){}var sp=Memory.alloc(8);sp.writeUInt(0);var asms=api.asms(d,sp),c=sp.readUInt();for(var i=0;i<c;i++){var a=asms.add(i*Process.pointerSize).readPointer();var im=api.asmImg(a);if(im&&!im.isNull())IMGS[rs(api.imgName(im))]=im;}}
function img(n){if(IMGS[n])return IMGS[n];allImages();return IMGS[n];}
function cls(p,ns,n){if(!p)return null;var k=api.clsFromName(p,mstr(ns),mstr(n));if(!k||k.isNull())return null;try{api.clsInit(k);}catch(e){}return k;}
function ma(k,n,a){try{var mi=api.methFromName(k,mstr(n),a);if(!mi||mi.isNull())return null;var fp=mi.readPointer();return (fp&&!fp.isNull())?fp:null;}catch(e){return null;}}
var cs=img("Assembly-CSharp.dll"),ext=img("Externals.dll"),core=img("UnityEngine.CoreModule.dll");
var lm=cls(cs,"LmgLib","LUILayerManager"), wbc=cls(cs,"Wine","WineButton"), ulc=cls(ext,"","UILabel");
var C=cls(core,"UnityEngine","Component"),G=cls(core,"UnityEngine","GameObject"),T=cls(core,"UnityEngine","Transform"),O=cls(core,"UnityEngine","Object");
var lmUpd=lm?ma(lm,"Update",0):null, lmTop=lm?ma(lm,"get_TopLayer",0):null;
var uGo=ma(C,"get_gameObject",0),uTr=ma(C,"get_transform",0),uCc=ma(T,"get_childCount",0),uCh=ma(T,"GetChild",1),uNm=ma(O,"get_name",0),uGc=ma(G,"GetComponent",1),uAct=ma(G,"get_activeInHierarchy",0),uTxt=ulc?ma(ulc,"get_text",0):null;
var tWB=wbc?api.typeGetObject(api.classGetType(wbc)):null, tUL=ulc?api.typeGetObject(api.classGetType(ulc)):null;
var N={};try{N.go=new NativeFunction(uGo,"pointer",["pointer"]);}catch(e){}try{N.tr=new NativeFunction(uTr,"pointer",["pointer"]);}catch(e){}try{N.cc=new NativeFunction(uCc,"int",["pointer"]);}catch(e){}try{N.ch=new NativeFunction(uCh,"pointer",["pointer","int"]);}catch(e){}try{N.nm=new NativeFunction(uNm,"pointer",["pointer"]);}catch(e){}try{N.gc=new NativeFunction(uGc,"pointer",["pointer","pointer"]);}catch(e){}try{N.act=new NativeFunction(uAct,"int",["pointer"]);}catch(e){}try{N.txt=new NativeFunction(uTxt,"pointer",["pointer"]);}catch(e){}
var MGR=null; if(lmUpd){Interceptor.attach(lmUpd,{onEnter:function(a){MGR=a[0];}});}
function comp(go,t){if(!t||!go||go.isNull())return null;try{var c=N.gc(go,t);return (c&&!c.isNull())?c:null;}catch(e){return null;}}
function labels(tr,d,b,out){if(!tr||tr.isNull()||d>4||b.n<=0)return;b.n--;try{var go=N.go(tr),ul=comp(go,tUL);if(ul){try{var s=istr(N.txt(ul));if(s)out.push(s);}catch(e){}}var cc=N.cc(tr);for(var i=0;i<cc&&b.n>0;i++)labels(N.ch(tr,i),d+1,b,out);}catch(e){}}
function walk(tr,d,parent,out,b){if(!tr||tr.isNull()||d>9||b.n<=0)return;b.n--;try{var go=N.go(tr),nm=istr(N.nm(go)),inH=N.act?N.act(go):1,wb=comp(go,tWB);if(wb&&inH===1){var en=1;try{en=wb.add(0x90).readU8();}catch(e){}if(en){var ls=[];labels(tr,0,{n:30},ls);out.push({name:nm,parent:parent,labels:ls,wb:wb.toString()});}}var cc=N.cc(tr);for(var i=0;i<cc&&b.n>0;i++)walk(N.ch(tr,i),d+1,nm,out,b);}catch(e){}}
rpc.exports={report:function(){ if(!MGR||!lmTop)return {err:"no manager"}; var top=new NativeFunction(lmTop,"pointer",["pointer"])(MGR); if(!top||top.isNull())return {err:"no top"}; var k=api.objClass(top); var cn=k?rs(api.clsName(k)):""; var tr=N.tr(top); var out=[]; walk(tr,0,"",out,{n:1200}); return {topClass:cn, out:out}; }};
})();
