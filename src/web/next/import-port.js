function fileImportPort(id,request,invalidate,signal){
  const session=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
  const send=(path,options)=>request(id,path,{...options,headers:{...options.headers,'X-Import-Session':session}});
  const post=(path,data,read=false)=>send(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),...(read?{signal}:{})});
  const batch=(key,action)=>`imports/${encodeURIComponent(key)}/${action}`;
  return {
    list:()=>send('imports',{signal}),
    upload:file=>send('imports/preview',{method:'POST',signal,headers:{'X-File-Name':encodeURIComponent(file.name)},body:file}),
    page:(token,page)=>send(`imports/page?page=${page}`,{signal,headers:{'X-Import-Token':token}}),
    apply:importTokens=>post('imports',{importTokens}),
    again:key=>post(batch(key,'reimport'),{}),
    inspect:key=>post(batch(key,'revert'),{},true),
    revert:key=>post(batch(key,'revert'),{apply:true}),
    invalidate:()=>invalidate(id)
  };
}
