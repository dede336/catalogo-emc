'use strict';
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {pipeline}=require('node:stream');
const {createGzip,createBrotliDecompress}=require('node:zlib');
const {createShareHandler,modelSource,readModel,locateAsset}=require('./share.cjs');
const {createCatalogAccounts}=require('./accounts.cjs');
const {createProductionCatalog}=require('./production-catalog.cjs');
const {createSalesHandler}=require('./sales.cjs');
const {createInventoryHandler}=require('./inventory.cjs');
const {productForAsset,productForModel}=require('./diversos.cjs');
const {createSpaceChecklistHandler}=require('./space-checklist.cjs');
const root=path.join(__dirname,'public');
const productionCatalog=createProductionCatalog(root);
const password=process.env.CATALOG_PASSWORD;if(!password)throw Error('Configure CATALOG_PASSWORD no ambiente do servidor.');
const accounts=createCatalogAccounts({password});
const salesRequest=createSalesHandler({root,accounts});
const inventoryRequest=createInventoryHandler({root,accounts});
function authorized(req){
 const role=accounts.session(req)?.role;
 return role==='admin'||role==='emc';
}
async function serveCatalogModel(req,res,pathname){
 const route=pathname.match(/^\/api\/catalog-model\/([1-9]|1[0-9]|2[0-5]|cama2m|tramp[1-7])$/);
 if(!route)return false;
 const noStore={'Cache-Control':'no-store'};
 if(req.method!=='GET'){res.writeHead(405,{...noStore,Allow:'GET'}).end();return true}
 if(!authorized(req)){res.writeHead(403,noStore).end();return true}
 try{
  const html=await fs.promises.readFile(path.join(root,'index.html'),'utf8');
  const source=modelSource(html,route[1]);
  if(!source?.salt){res.writeHead(404,noStore).end();return true}
  const data=await readModel(source,root,password);
  res.writeHead(200,{...noStore,'Content-Type':'model/gltf-binary','Content-Length':data.length}).end(data);
 }catch(error){
  console.error('Falha ao abrir modelo autenticado:',error.message);
  if(!res.destroyed)res.writeHead(error.code==='ENOENT'?404:503,noStore).end();
 }
 return true;
}
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.svg':'image/svg+xml','.bin':'application/octet-stream'};
async function canOpenDiversos(req,product){
 const access=await accounts.diversosAccess(req);
 return access.admin || access.products.includes(product);
}
const sharedRequest=createShareHandler({root,password,authorized,
 isAdmin:req=>accounts.session(req)?.role==='admin',
 canSharePrice:async req=>Boolean((await accounts.profile(req))?.canSell),
 saleModel:salesRequest.saleModel,
 canOpenModel:(req,model)=>{
  const product=productForModel(model);
  return !product || canOpenDiversos(req,product);
 }
});
const spaceChecklistRequest=createSpaceChecklistHandler({accountRole:req=>accounts.session(req)?.role});
const publicPages = new Map([
 ['/emc', 'index.html'],
 ['/conta', 'conta.html'],
 ['/index.html', 'index.html'],
 ['/space-jump', 'space-jump.html']
]);
const publicAssets = new Set([
 '/entradas.css',
 '/account-icon.js',
 '/model-colors.js',
 '/assets/carpete-cinza.jpg',
 '/assets/nav-sales.png',
 '/assets/nav-user-admin.png',
 '/assets/nav-user-emc.png',
 '/assets/nav-user-space.png',
 '/assets/f1ac55cd8529aafd7b72d878.png',
 '/assets/space-power-jump-logo.png'
]);
const server=http.createServer(async(req,res)=>{
 res.setHeader('X-Content-Type-Options','nosniff');
 let url,pathname;try{url=new URL(req.url,'http://localhost');pathname=path.posix.normalize(decodeURIComponent(url.pathname))}catch{res.writeHead(400).end();return}
 if(pathname==='/health'){res.writeHead(200,{'Content-Type':'application/json'}).end('{"ok":true}');return}
 if(await accounts.handle(req,res,pathname))return;
 if(await salesRequest(req,res,pathname))return;
 if(await inventoryRequest(req,res,pathname))return;
 if(await serveCatalogModel(req,res,pathname))return;
 if((req.method==='GET'||req.method==='HEAD') && (pathname==='/'||pathname==='/entrada.html')){
  res.writeHead(303,{'Location':'/conta','Cache-Control':'no-store'}).end();return
 }
 if((req.method==='GET'||req.method==='HEAD') && ['/emc','/emc/','/index.html'].includes(pathname)){
  try {
   const profile=await accounts.profile(req);
   const role=profile?.role;
   if(role!=='emc' && role!=='admin'){
    res.writeHead(303,{'Location':role==='space'?'/space-jump/checklist':'/conta','Cache-Control':'no-store'}).end();return
   }
   if(profile.emcRole==='producao'){
    const body=await productionCatalog.page();
    res.writeHead(200,{'Cache-Control':'no-store','Content-Type':'text/html; charset=utf-8','Content-Length':body.length});
    res.end(req.method==='HEAD'?undefined:body);return
   }
  }catch(error){
   console.error('Falha ao abrir catálogo:',error.message);
   res.writeHead(503,{'Cache-Control':'no-store'}).end();return
  }
 }
 if(await sharedRequest(req,res,pathname))return;
 if(await spaceChecklistRequest(req,res,pathname))return;
 if(!['GET','HEAD'].includes(req.method)){res.writeHead(405).end();return}
 if(pathname==='/emc/'||pathname==='/space-jump/'){
  res.writeHead(308,{Location:pathname.slice(0,-1)+url.search}).end();return
 }
 const entry=publicPages.get(pathname);
 if(!entry&&!publicAssets.has(pathname)&&!authorized(req)){res.writeHead(401,{'Cache-Control':'no-store'}).end();return}
 let presentation=false;
 if(pathname.startsWith('/assets/') && /\.(?:png|webp|jpe?g)(?:\.(?:br|gz|gzip))?$/i.test(pathname)){
  try{
   presentation=await productionCatalog.isPresentation(pathname);
   if(presentation && (await accounts.profile(req))?.emcRole==='producao'){
    res.writeHead(403,{'Cache-Control':'no-store'}).end();return
   }
  }catch(error){
   console.error('Falha ao verificar apresentação:',error.message);
   res.writeHead(503,{'Cache-Control':'no-store'}).end();return
  }
 }
 const restricted=pathname.startsWith('/assets/diversos/');
 if(restricted){
  try{
   if(!await canOpenDiversos(req,productForAsset(pathname))){
    res.writeHead(403,{'Cache-Control':'no-store'}).end();return
   }
  }catch(error){
   console.error('Falha ao verificar acesso a Diversos:',error.message);
   res.writeHead(503,{'Cache-Control':'no-store'}).end();return
  }
 }
 const file=path.resolve(root,entry||'.'+pathname);if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return}
 let asset;
 try{asset=await locateAsset(file);if(!asset.stat.isFile())throw Error()}catch{res.writeHead(404).end();return}
 const {stat,packed}=asset;
 const extension=path.extname(file);
 const compressible=extension==='.glb' && stat.size>=512*1024;
 const acceptsEncoding=name=>(req.headers['accept-encoding']||'').split(',').some(value=>{
  const [encoding,...parameters]=value.trim().toLowerCase().split(';');
  return encoding.trim()===name && !parameters.some(parameter=>/^q\s*=\s*0(?:\.0*)?$/.test(parameter.trim()));
 });
 const encoding=packed&&acceptsEncoding('br')?'br':compressible&&acceptsEncoding('gzip')?'gzip':null;
 const headers={'Content-Type':mime[extension]||'application/octet-stream','Cache-Control':entry||restricted||presentation?'no-store':'private, max-age=86400'};
 if(compressible||packed) headers.Vary='Accept-Encoding';
 if(encoding) headers['Content-Encoding']=encoding;
 if(encoding==='br'||(!encoding&&!packed)) headers['Content-Length']=stat.size;
 res.writeHead(200,headers);
 if(req.method==='HEAD'){res.end();return}
 const streams=[fs.createReadStream(asset.file)];
 if(packed&&encoding!=='br') streams.push(createBrotliDecompress());
 if(encoding==='gzip') streams.push(createGzip({level:1}));
 pipeline(...streams,res,()=>{});
});
server.listen(Number(process.env.PORT||8080),process.env.HOST||'127.0.0.1',()=>console.log('Catálogo EMC iniciado.'));

