(function(){
var SO="libil2cpp.so";
function nf(k,r,a){var p=Module.findExportByName(SO,k);return p?new NativeFunction(p,r,a):null;}
function rs(p){try{return (!p||p.isNull())?"":(Memory.readUtf8String(p)||"");}catch(e){return "";}}
function mstr(s){return Memory.allocUtf8String(s);}
function cstr(sp){try{if(!sp||sp.isNull())return "";var n=sp.add(16).readInt();if(n<0||n>300000)return "<bad>";return Memory.readUtf16String(sp.add(20),Math.min(n,160));}catch(e){return "<err>";}}
var api={
 domainGet:nf("il2cpp_domain_get","pointer",[]),attach:nf("il2cpp_thread_attach","pointer",["pointer"]),
 asms:nf("il2cpp_domain_get_assemblies","pointer",["pointer","pointer"]),asmImg:nf("il2cpp_assembly_get_image","pointer",["pointer"]),
 imgName:nf("il2cpp_image_get_name","pointer",["pointer"]),clsFromName:nf("il2cpp_class_from_name","pointer",["pointer","pointer","pointer"]),
 clsMeths:nf("il2cpp_class_get_methods","pointer",["pointer","pointer"]),methName:nf("il2cpp_method_get_name","pointer",["pointer"]),
 methArgc:nf("il2cpp_method_get_param_count","uint32",["pointer"]),methParam:nf("il2cpp_method_get_param","pointer",["pointer","uint32"]),
 typeName:nf("il2cpp_type_get_name","pointer",["pointer"]),clsName:nf("il2cpp_class_get_name","pointer",["pointer"]),
 clsNs:nf("il2cpp_class_get_namespace","pointer",["pointer"]),clsFields:nf("il2cpp_class_get_fields","pointer",["pointer","pointer"]),
 fldName:nf("il2cpp_field_get_name","pointer",["pointer"]),fldOff:nf("il2cpp_field_get_offset","int",["pointer"]),
 fldType:nf("il2cpp_field_get_type","pointer",["pointer"]),staticGet:nf("il2cpp_field_static_get_value","void",["pointer","pointer"]),
 methFromName:nf("il2cpp_class_get_method_from_name","pointer",["pointer","pointer","int"]),
 objClass:nf("il2cpp_object_get_class","pointer",["pointer"])
};
var base=Process.getModuleByName(SO).base;
var IMG={};
function img(name){
 if(IMG[name]!==undefined)return IMG[name];
 var d=api.domainGet();try{api.attach(d);}catch(e){}
 var sp=Memory.alloc(8);sp.writeUInt(0);
 var arr=api.asms(d,sp),c=sp.readUInt(),found=null;
 for(var i=0;i<c;i++){
  var asm=arr.add(i*Process.pointerSize).readPointer();
  var im=api.asmImg(asm);
  if(im&&!im.isNull()&&rs(api.imgName(im))===name){found=im;break;}
 }
 IMG[name]=found;return found;
}
function tn(t){try{return rs(api.typeName(t));}catch(e){return "?";}}
function getCls(imgName,ns,name){
 var im=img(imgName);if(!im)return null;
 var k=api.clsFromName(im,mstr(ns),mstr(name));
 return (k&&!k.isNull())?k:null;
}
var HOOKED={};
function hk(imgName,ns,cls,meth,argc,kind){
 var k=getCls(imgName,ns,cls);if(!k)return "no class "+ns+"."+cls;
 var it=Memory.alloc(Process.pointerSize);it.writePointer(ptr(0));
 var m,n=0,hit=0;
 while((m=api.clsMeths(k,it))&&!m.isNull()&&n<600){
  n++;
  if(rs(api.methName(m))!==meth)continue;
  if(argc>=0&&api.methArgc(m)!==argc)continue;
  var addr=m.readPointer();
  if(HOOKED[addr.toString()])continue;
  HOOKED[addr.toString()]=1;
  (function(tag,mArgs){
   Interceptor.attach(addr,{
    onEnter:function(a){
     try{
      var rec={t:"call",fn:tag,args:mArgs};
      if(mArgs.length>=2&&mArgs[1]==="string")rec.a1=cstr(a[1]);
      if(mArgs.length>=3&&mArgs[2]==="string")rec.a2=cstr(a[2]);
      if(mArgs.length>=2&&/Byte\[\]/.test(mArgs[1]||"")){
       try{var arr=a[1];rec.a1len=arr&&!arr.isNull()?arr.add(0x18).readInt():null;}catch(e){}
      }
      send(rec);
     }catch(e){send({t:"err",err:""+e});}
    },
    onLeave:function(rv){
     try{
      if(rv&&!rv.isNull()&&!rv.toInt32())return;
      if(kind==="retlen"&&rv&&!rv.isNull()){
       try{send({t:"ret",fn:cls+"."+meth,len:rv.add(0x18).readInt()});}catch(e){}
      }
     }catch(e){}
    }
   });
  })(cls+"."+meth,(function(){var o=[];var ac=api.methArgc(m);for(var i=0;i<ac;i++)o.push(tn(api.methParam(m,i)));return o;})());
  hit++;
 }
 return hit;
}

// ---- Account 轮询（检测指针替换与数值回退） ----
var R={},lastKey="",lastGold=null,lastGem=null;
function resolve(){
 var im=img("Assembly-CSharp.dll");if(!im)return false;
 var K=api.clsFromName(im,mstr("Kengo"),mstr("Kengo"));
 var A=api.clsFromName(im,mstr("Kengo"),mstr("Account"));
 if(!K||K.isNull()||!A||A.isNull())return false;
 var it=Memory.alloc(Process.pointerSize);it.writePointer(ptr(0));var f;
 while((f=api.clsFields(K,it))&&!f.isNull()){ if(rs(api.fldName(f))==="Account"){R.accField=f;break;} }
 if(!R.accField)return false;
 R.getGold=api.methFromName(A,mstr("get_TotalGold"),0);
 R.getGem=api.methFromName(A,mstr("get_TotalGem"),0);
 R.getGold=R.getGold&&!R.getGold.isNull()?R.getGold.readPointer():null;
 R.getGem=R.getGem&&!R.getGem.isNull()?R.getGem.readPointer():null;
 return true;
}
function readAccount(){
 var b=Memory.alloc(8);b.writePointer(ptr(0));
 api.staticGet(R.accField,b);
 return b.readPointer();
}
function hookCryptInt(){
 var k=getCls("Assembly-CSharp.dll","Boson","BS_CryptInt");if(!k)return "no cls";
 var it=Memory.alloc(Process.pointerSize);it.writePointer(ptr(0));var m,n=0,hit=0;
 while((m=api.clsMeths(k,it))&&!m.isNull()&&n<200){
  n++;
  var mn=rs(api.methName(m));
  if(mn!=="Read"&&mn!=="Write")continue;
  var ac=api.methArgc(m),ps=[];
  for(var i=0;i<ac;i++)ps.push(tn(api.methParam(m,i)));
  var addr=m.readPointer();
  if(HOOKED[addr.toString()])continue;HOOKED[addr.toString()]=1;
  (function(tag,argc){
   Interceptor.attach(addr,{onEnter:function(a){
    try{
     var rec={t:"cryptint",fn:tag,args:argc};
     if(argc>=1){var d=a[1];rec.dest=d?d.toString():null;if(d&&!d.isNull()){try{rec.v=d.readInt();}catch(e){}}}
     var acc=null;try{acc=readAccount();}catch(e){}
     if(acc&&!acc.isNull()){rec.goldAddr=acc.add(72).toString();rec.gemAddr=acc.add(76).toString();rec.isGold=(rec.dest===rec.goldAddr);rec.isGem=(rec.dest===rec.gemAddr);}
     send(rec);
    }catch(e){send({t:"err",err:""+e});}
   }});
  })(mn,ac);
  hit++;
 }
 return hit;
}

rpc.exports={
 cryptInts:hookCryptInt,
 hooks:function(){
  var r={};
  r.postA=hk("Assembly-CSharp.dll","Kengo","ServerComm","Post",3,"");
  r.postB=hk("Assembly-CSharp.dll","Kengo","ServerComm","Post",6,"");
  r.sendReq=hk("Assembly-CSharp.dll","Kengo","ServerComm","SendRequest",6,"");
  r.ppSet=hk("UnityEngine.CoreModule.dll","UnityEngine","PlayerPrefs","SetString",2,"");
  r.ppSave=hk("UnityEngine.CoreModule.dll","UnityEngine","PlayerPrefs","Save",0,"");
  r.fileBytes=hk("mscorlib.dll","System.IO","File","WriteAllBytes",2,"");
  r.fileText=hk("mscorlib.dll","System.IO","File","WriteAllText",2,"");
  r.textWrite=hk("mscorlib.dll","System.IO","File","WriteAllText",3,"");
  r.serSave=hk("Assembly-CSharp.dll","Kengo","LocalDataSerializer","Save",1,"");
  r.serLoad=hk("Assembly-CSharp.dll","Kengo","LocalDataSerializer","Load",0,"retlen");
  r.dsSave=hk("Assembly-CSharp.dll","Kengo","LocalStorage","SaveDatasheet",1,"");
  r.dsLoad=hk("Assembly-CSharp.dll","Kengo","LocalStorage","LoadDatasheet",0,"");
  r.bosonTo=hk("Assembly-CSharp.dll","Kengo","GameDataBoson","ToBoson",1,"retlen");
  r.bosonFrom=hk("Assembly-CSharp.dll","Kengo","GameDataBoson","FromBoson",1,"");
  r.sockSend=hk("Assembly-CSharp.dll","Kengo","ClientSocket","SendTo",4,"");
  r.sockRecv=hk("Assembly-CSharp.dll","Kengo","ClientSocket","ReceiveLoop",0,"");
  r.sockDisp=hk("Assembly-CSharp.dll","Kengo","ClientSocket","DispatchPackets",1,"");
  r.sockHost=hk("Assembly-CSharp.dll","Kengo","ClientSocket","SetServerHost",1,"");
  r.udpPing=hk("Assembly-CSharp.dll","Kengo","UdpCommHandler","SendPing",1,"");
  r.udpRecv=hk("Assembly-CSharp.dll","Kengo","UdpCommHandler","OnPacketReceived",1,"");
  r.bsAccW=hk("Assembly-CSharp.dll","Boson","BS_Account","Write",2,"");
  r.bsAccWi=hk("Assembly-CSharp.dll","Boson","BS_Account","WriteInst",2,"");
  r.bsAccR=hk("Assembly-CSharp.dll","Boson","BS_Account","ReadInst",2,"");
  r.accCtor=hk("Assembly-CSharp.dll","Kengo","Account",".ctor",-1,"");
  r.loginOk=hk("Assembly-CSharp.dll","Kengo","ServerLogin","OnLoginSuccess",1,"");
  return r;
 },
 tick:function(){
  if(!resolve())return {err:"resolve failed"};
  var acc=readAccount(); if(!acc||acc.isNull())return {err:"no account"};
  var g=null,e=null;
  try{ g=new NativeFunction(R.getGold,"int",["pointer"])(acc); }catch(x){}
  try{ e=new NativeFunction(R.getGem,"int",["pointer"])(acc); }catch(x){}
  var key=acc.toString();
  var out={acc:key,gold:g,gem:e};
  if(key!==lastKey){ out.accChanged=[lastKey,key]; lastKey=key; }
  if(lastGold!==null&&g!==lastGold)out.goldChanged=[lastGold,g];
  if(lastGem!==null&&e!==lastGem)out.gemChanged=[lastGem,e];
  lastGold=g;lastGem=e;
  return out;
 }
};
})();
