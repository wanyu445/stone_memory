// 资源引用只解析当前主题下的单个图片文件，不接受任意路径。
function bookPort(routes){
  const part=encodeURIComponent;
  return {
    read:id=>routes.readSection(id,'notes'),
    cover(id,key,path){
      const name=/^asset:([\p{L}\p{N}-]+-[0-9a-f]{10}\.(?:png|jpg|webp))$/u.exec(path)?.[1];
      return name?routes.notebookAsset(id,key,name):null;
    },
    detail:(id,key)=>routes.notebook(id,'notebooks/entries/'+part(key)),
    write:(id,kind,key,change)=>routes.notebook(id,'notebooks/'+(kind==='note'?'entries':'topics')+(key?'/'+part(key):''),{
      method:key?'PATCH':'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(change)
    }),
    upload:(id,key,file)=>routes.notebook(id,'notebooks/assets/'+part(key),{
      method:'POST',body:file,headers:{'Content-Type':file.type,'x-file-name':'image.'+({'image/png':'png','image/jpeg':'jpg','image/webp':'webp'})[file.type]}
    }),
    image(id,key,path){
      const name=/^\.\.\/assets\/([^\\/\s%?#]+\.(?:png|jpe?g|webp|gif|avif))$/i.exec(path)?.[1];
      return name?routes.notebookAsset(id,key,name):null;
    }
  };
}
