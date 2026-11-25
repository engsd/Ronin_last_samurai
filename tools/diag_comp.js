(function(){
var SO="libil2cpp.so";
function nf(k,r,a){var p=Module.findExportByName(SO,k);return p?new NativeFunction(p,r,a):null;}
function rs(p){try{return (!p||p.isNull())?"":(Memory.readUtf8String(p)||"");}catch(e){return "";}}
function mstr(s){return Memory.allocUtf8String(s);}
function istr(s){try{if(!s||s.isNull())return "";var n=s.add(0x10).readInt();if(n<0||n>300)return "?";return s.add(0x14).readUtf16String(n);}catch(e){return "?";}}
var api={domainGet:nf("il2cpp_domain_get","pointer",[]),attach:nf("il2cpp_thread_attach","pointer",["pointer"]),asms:nf("il2cpp_domain_get_assemblies","pointer",["pointer","pointer"]),asmImg:nf("il2cpp_assembly_get_image","pointer",["pointer"]),imgName:nf("il2cpp_image_get_name","pointer",["pointer"]),clsFromName:nf("il2cpp_class_from_name","pointer","pointer"),clsInit:nf("il2cpp_class_init","void",["pointer"]),methFromName:nf("il2cpp_class_get_method_from_name","pointer",["pointer","pointer","int"]),objClass:nf("il2cpp_object_get_class","pointer",["pointer"]),clsName:nf("il2cpp_class_get_name","pointer",["pointer"])};
var IMGS={};
function allImages(){var d=api.domainGet();try{api.attach(d);}catch(e){}var sp=Memory.alloc(8);sp.writeUInt(0);var asms=api.asms(d,sp),c=sp.readUInt();for(var i=0;i<c;i++){var a=asms.add(i*Process.pointerSize).readPointer();var im=api.asmImg(a);if(im&&!im.isNull())IMGS[rs(api.imgName(im))]=im;}}
function img(n){if(IMGS[n])return IMGS[n];allImages();return IMGS[n];}
function cls(p,ns,n){if(!p)return null;var k=api.clsFromName(p,mstr(ns),mstr(n));if(!k||k.isNull())return null;try{api.clsInit(k);}catch(e){}return k;}
function ma(k,n,a){try{var mi=api.methFromName(k,mstr(n),a);if(!mi||mi.isNull())return null;var fp=mi.readPointer();return (fp&&!fp.isNull())?fp:null;}catch(e){return null;}}
var cs=img("Assembly-CSharp.dll"),core=img("UnityEngine.CoreModule.dll");
var lm=cls(cs,"LmgLib","LUILayerManager");
var C=cls(core,"UnityEngine","Component"),G=cls(core,"UnityEngine","GameObject"),T=cls(core,"UnityEngine","Transform"),O=cls(core,"UnityEngine","Object");
var lmUpd=lm?ma(lm,"Update",0):null, lmTop=lm?ma(lm,"get_TopLayer",0):null;
var uGo=ma(C,"get_gameObject",0),uTr=ma(C,"get_transform",0),uCc=ma(T,"get_childCount",0),uCh=ma(T,"GetChild",1),uNm=ma(O,"get_name",0),uGcs=ma(G,"GetComponents",0);
var N={};try{N.go=new NativeFunction(uGo,"pointer",["pointer"]);}catch(e){}try{N.tr=new NativeFunction(uTr,"pointer",["pointer"]);}catch(e){}try{N.cc=new NativeFunction(uCc,"int",["pointer"]);}catch(e){}try{N.ch=new NativeFunction(uCh,"pointer",["pointer","int"]);}catch(e){}try{N.nm=new NativeFunction(uNm,"pointer",["pointer"]);}catch(e){}try{N.gcs=new NativeFunction(uGcs,"pointer",["pointer"]);}catch(e){}
var MGR=null; if(lmUpd){Interceptor.attach(lmUpd,{onEnter:function(a){MGR=a[0];}});}
function clsOf(o){try{var k=api.objClass(o);return k?rs(api.clsName(k)):"?";}catch(e){return "?";}}
function comps(go){var r=[];try{var arr=N.gcs(go);if(arr&&!arr.isNull()){var n=arr.add(0x18).readInt();for(var i=0;i<n&&i<30;i++){var p=arr.add(0x20+i*Process.pointerSize).readPointer();if(p&&!p.isNull())r.push(clsOf(p));}}}catch(e){}return r;}
var OUT=[];
function walk(tr,d,path,b){if(!tr||tr.isNull()||d>12||b.n<=0)return;b.n--;try{var go=N.go(tr),nm=istr(N.nm(go)),p2=path+"/"+nm;
if(/Button_Start|Battle_Start|^Button$|GoldEvent/.test(nm)){OUT.push({path:p2,comps:comps(go)});}
var cc=N.cc(tr);for(var i=0;i<cc&&b.n>0;i++)walk(N.ch(tr,i),d+1,p2,b);}catch(e){}}
rpc.exports={report:function(){ if(!MGR||!lmTop)return {err:"no manager"}; var top=new NativeFunction(lmTop,"pointer",["pointer"])(MGR); if(!top||top.isNull())return {err:"no top"}; OUT=[]; walk(N.tr(top),0,"",{n:5000}); return {out:OUT}; }};
})();
