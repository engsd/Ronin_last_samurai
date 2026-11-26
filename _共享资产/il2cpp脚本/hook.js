(function () {
  var SO = "libil2cpp.so";
  var lw = null;
  try { var lp = Module.findExportByName("liblog.so", "__android_log_write");
    if (lp) lw = new NativeFunction(lp, "int", ["int","pointer","pointer"]); } catch(e){}
  var tag = Memory.allocUtf8String("InfGold");
  function log(s){ try{ if(lw) lw(4, tag, Memory.allocUtf8String("[InfGold] "+s)); }catch(e){} }
  function nf(k,r,a){ try{ var p=Module.findExportByName(SO,k); return p?new NativeFunction(p,r,a):null; }catch(e){ return null; } }
  function rs(p){ try{ return (!p||p.isNull())?"":(Memory.readUtf8String(p)||""); }catch(e){ return ""; } }

  var api=null;
  function build(){
    api = {
      domainGet: nf("il2cpp_domain_get","pointer",[]),
      attach: nf("il2cpp_thread_attach","pointer",["pointer"]),
      asms: nf("il2cpp_domain_get_assemblies","pointer",["pointer","pointer"]),
      asmImg: nf("il2cpp_assembly_get_image","pointer",["pointer"]),
      imgName: nf("il2cpp_image_get_name","pointer",["pointer"]),
      clsFromName: nf("il2cpp_class_from_name","pointer",["pointer","pointer","pointer"]),
      clsInit: nf("il2cpp_class_init","void",["pointer"]),
      typeName: nf("il2cpp_type_get_name","pointer",["pointer"]),
      clsFields: nf("il2cpp_class_get_fields","pointer",["pointer","pointer"]),
      fldName: nf("il2cpp_field_get_name","pointer",["pointer"]),
      fldType: nf("il2cpp_field_get_type","pointer",["pointer"]),
      fldOff: nf("il2cpp_field_get_offset","int",["pointer"]),
      methName: nf("il2cpp_method_get_name","pointer",["pointer"]),
      methArgc: nf("il2cpp_method_get_param_count","uint32",["pointer"]),
      methFromName: nf("il2cpp_class_get_method_from_name","pointer",["pointer","pointer","int"]),
      clsMeths: nf("il2cpp_class_get_methods","pointer",["pointer","pointer"])
    };
    var miss=[]; for (var k in api) if(!api[k]) miss.push(k);
    if (miss.length){ log("MISSING "+miss.join(",")); return false; }
    return true;
  }
  function tn(t){ try{ return rs(api.typeName(t))||"?"; }catch(e){ return "?"; } }

  var img=null;
  function cls(ns,nm){
    try{ var k=api.clsFromName(img,Memory.allocUtf8String(ns),Memory.allocUtf8String(nm));
      if(k&&!k.isNull()){ try{api.clsInit(k);}catch(e){} } return k; }catch(e){ return null; }
  }
  function mp(ns,nm,mn,argc){
    try{
      var k=cls(ns,nm); if(!k||k.isNull()) return null;
      var mi=api.methFromName(k,Memory.allocUtf8String(mn),argc);
      if(!mi||mi.isNull()) return null;
      var fp=mi.readPointer(); return (fp&&!fp.isNull())?fp:null;
    }catch(e){ return null; }
  }

  function boot(){
    try{
      if(!Module.findBaseAddress(SO)){ setTimeout(boot,500); return; }
      if(!api&&!build()){ setTimeout(boot,500); return; }
      var d=api.domainGet();
      if(!d||d.isNull()){ setTimeout(boot,700); return; }
      try{ api.attach(d); }catch(e){}
      setTimeout(function(){ try{ run(d); }catch(e){ log("run err "+e); } }, 5000);
    }catch(e){ setTimeout(boot,800); }
  }

  function callerAddr(ctx){
    try{
      var bt=Thread.backtrace(ctx,Backtracer.FUZZY);
      for(var i=1;i<Math.min(bt.length,5);i++){
        var m=Process.findModuleByAddress(bt[i]);
        if(m) return m.name+"+0x"+bt[i].sub(m.base).toString(16);
      }
    }catch(e){}
    return "?";
  }

  function run(d){
    var sp=Memory.alloc(8); sp.writeUInt(0);
    var asms=api.asms(d,sp), c=sp.readUInt();
    for(var i=0;i<c;i++){
      var a=asms.add(i*Process.pointerSize).readPointer();
      var im=api.asmImg(a);
      if(im&&!im.isNull()&&rs(api.imgName(im))==="Assembly-CSharp.dll"){ img=im; break; }
    }
    if(!img){ log("no image"); return; }
    log("=== install v8 ===");

    // Packet 结构
    var pk = cls("Kengo","Packet");
    if(pk&&!pk.isNull()){
      var it=Memory.alloc(Process.pointerSize*2); it.writePointer(ptr(0));
      var n=0;
      while(n<30){ var f=api.clsFields(pk,it); if(!f||f.isNull()) break; n++;
        log("F Packet."+rs(api.fldName(f))+" @"+api.fldOff(f)+" : "+tn(api.fldType(f))); }
    }

    var nSend=0, nDisp=0, nErr=0, nPost=0;

    // 发送
    var sendTo=mp("Kengo","ClientSocket","SendTo",4);
    if(sendTo){
      Interceptor.attach(sendTo,{ onEnter:function(a){
        try{
          nSend++;
          if(nSend<=60) log("SEND #"+nSend+" a1="+a[1]+" a2="+a[2]+" a3="+a[3].toInt32()+" <- "+callerAddr(this.context));
        }catch(e){}
      }});
      log("hook SendTo ok");
    } else log("SendTo missing");

    // 收包分发
    var disp=mp("Kengo","ClientSocket","DispatchPackets",1);
    if(disp){
      Interceptor.attach(disp,{ onEnter:function(a){
        try{
          nDisp++;
          if(nDisp<=60) log("DISPATCH #"+nDisp+" arg1="+a[1]);
        }catch(e){}
      }});
      log("hook DispatchPackets ok");
    } else log("DispatchPackets missing");

    // 错误回调
    var onErr=mp("Kengo","NetworkHandler","OnError",1);
    if(onErr){
      Interceptor.attach(onErr,{ onEnter:function(a){
        try{
          nErr++;
          var v=a[1], s="";
          if(v&&!v.isNull()){
            try{ s=Memory.readUtf8String(v)||""; }catch(e){}
            if(!s||s.length>200||/[\x00-\x08]/.test(s)){
              try{ s="[obj]"+v+" class="+rs(api.typeName(v.readPointer().add(0))); }catch(e){}
            }
          }
          log("ONERROR #"+nErr+" arg="+s+" <- "+callerAddr(this.context));
        }catch(e){}
      }});
      log("hook OnError ok");
    } else log("OnError missing");

    // HTTP 通路
    var post=mp("Kengo","ServerComm","Post",6);
    if(post){
      Interceptor.attach(post,{ onEnter:function(a){
        try{
          nPost++;
          if(nPost<=40) log("POST #"+nPost+" url="+rs(a[1])+" <- "+callerAddr(this.context));
        }catch(e){}
      }});
      log("hook Post(6) ok");
    } else log("Post(6) missing");

    var req=mp("Kengo","ServerComm","SendRequest",6);
    if(req){
      Interceptor.attach(req,{ onEnter:function(a){
        try{ if(nPost<=40){ nPost++; log("REQ #"+nPost+" a1="+a[1]+" a2="+a[2]+" <- "+callerAddr(this.context)); } }catch(e){}
      }});
      log("hook SendRequest ok");
    } else log("SendRequest missing");

    log("=== READY v8 ===");
  }
  boot();
})();
