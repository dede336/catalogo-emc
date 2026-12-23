'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { gunzip, brotliDecompress } = require('node:zlib');
const colorHistory = require('./share-colors.cjs');
const palettes = require('./public/model-colors.js');

const deriveKey = promisify(crypto.pbkdf2);
const unzip = promisify(gunzip);
const unpackGlb = promisify(brotliDecompress);
const lifetime = 7 * 24 * 60 * 60;
const modelPattern = /^(?:[1-9]|1[0-9]|2[0-5]|cama2m|tramp[1-7]|playgroundbaby2?|lagares[23]?|trairas|modelo2037|modelo2050novo|ext[0-9]{4})$/;
const babyModels = new Map([
  ['playgroundbaby', {title:'Playground Baby • Modelo 1', file:'assets/diversos/playground-baby-tubos-redondos.glb'}],
  ['playgroundbaby2', {title:'Playground Baby • Modelo 2', file:'assets/diversos/playground-baby-sem-rampa-direita.glb'}]
]);
const lagaresModels = new Map([
  ['modelo2037', {title:'Modelo 2037', file:'assets/diversos/modelo-2037-3d.glb', decoder:true, dimensions:[9.4,null,3.73], priceTile:'abrirDiversos2037'}],
  ['modelo2050novo', {title:'2050 Novo', file:'assets/diversos/2050-novo-3d.glb', packed:true, priceTile:'abrirDiversos2050Novo'}],
  ['trairas', {title:'TRAIRAS', file:'assets/diversos/trairas-3d.glb', decoder:true, uvModel:'trairas'}],
  ['lagares', {title:'Projeto Lagares', file:'assets/diversos/lagares-modelo.glb', decoder:true, uvModel:'projeto-lagares', priceTile:'abrirLagares'}],
  ['lagares2', {title:'Projeto Lagares • Modelo 2', file:'assets/diversos/modelo2-lagares-3d.glb', decoder:true, uvModel:'projeto-lagares-2'}],
  ['lagares3', {title:'Projeto Lagares • Modelo 3', file:'assets/diversos/modelo3-lagares-3d.glb', decoder:true, uvModel:'projeto-lagares-3'}],
]);
const tokenPattern = /^([a-z0-9]+)\.(\d{10})\.([a-f0-9]{32})(\.[cp])?(\.d(?:[1-9][0-9]?|100))?\.([a-f0-9]{64})$/;
const saleViewer = /^\/vendas\/3d\/([a-f0-9-]{36})\/([a-z0-9-]+)(?:\/(modelo\.glb))?$/;
const resetColors = /^\/api\/admin\/3d-personalizados\/([a-f0-9]{32})\/classico$/;
const customLifetime = 3 * 24 * 60 * 60;
const deviceCookie = 'emc_share_device';
const blocked = 'Este link já está vinculado a outro navegador. Peça um novo link ao vendedor para acessar por aqui.';
const deviceLimitReached = 'Este link atingiu o limite de aparelhos. Peça um novo link ao vendedor para acessar por aqui.';
const privateHeaders = {'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'};

function message(res, status, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, {...privateHeaders,'Content-Type':type,'Content-Security-Policy':"frame-ancestors 'none'"}).end(body);
  return true;
}

async function readShareKey(file) {
  try {
    await fs.writeFile(file, crypto.randomBytes(32), {flag:'wx',mode:0o600});
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const key = await fs.readFile(file);
  if (key.length !== 32) throw Error('Chave de compartilhamento inválida.');
  return key;
}

function signature(key, payload) {
  return crypto.createHmac('sha256',key).update(payload).digest('hex');
}

function readDevice(req) {
  const prefix = deviceCookie+'=';
  const device = (req.headers.cookie || '').split(';').map(cookie=>cookie.trim())
    .find(cookie=>cookie.startsWith(prefix))?.slice(prefix.length);
  return /^[a-f0-9]{64}$/.test(device || '') ? device : null;
}

const deviceDigest = device => crypto.createHash('sha256').update(device).digest('hex');

async function readBinding(file) {
  try {
    return await fs.readFile(file,'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

async function bindDevice(file, device) {
  const temp = file+'.'+crypto.randomBytes(8).toString('hex')+'.tmp';
  await fs.writeFile(temp,deviceDigest(device),{flag:'wx',mode:0o600});
  try {
    // Publish the complete record atomically so only one first open can win.
    await fs.link(temp,file);
    return true;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    return false;
  } finally {
    await fs.unlink(temp);
  }
}

function requiresBinding(model, custom, limit) {
  return Boolean(limit) || (!custom && !babyModels.has(model) && !lagaresModels.has(model) && !model.startsWith('ext'));
}

async function getDeviceSlots(file, limit) {
  const paths = limit
    ? Array.from({length:limit}, (_,i) => file+'.s'+(i+1))
    : [file];
  const values = await Promise.all(paths.map(readBinding));
  return paths.map((path,i) => ({path, value:values[i]}));
}

async function claimDeviceSlot(slots, device) {
  for (const slot of slots) {
    if (slot.value === null && await bindDevice(slot.path,device)) return true;
  }
  return false;
}

async function removeExpiredBindings(directory, now) {
  for (const file of await fs.readdir(directory)) {
    const match = /^(\d{10})\.[a-f0-9]{32}(?:\.s\d{1,3})?(?:\.[a-f0-9]{16}\.tmp)?$/.exec(file);
    if (match && Number(match[1]) < now-86400) {
      await fs.rm(path.join(directory,file),{force:true});
    }
  }
}

function modelSource(html, model) {
  if (babyModels.has(model)) return babyModels.get(model);
  const diverso = lagaresModels.get(model);
  if (diverso) {
    if (!diverso.priceTile) return diverso;
    const tilePattern = new RegExp('<button\\b[^>]*\\bid="' + diverso.priceTile + '"[^>]*>([\\s\\S]*?)</button>');
    const tile = html.match(tilePattern)?.[1];
    const price = tile?.match(/<span class="emc-card-price">(R\$ \d{1,3}(?:\.\d{3})*,\d{2})<\/span>/)?.[1];
    return {...diverso, price};
  }
  if (model.startsWith('ext')) {
    const id = model.slice(3);
    const listing = html.match(/<script type="application\/json" id="ext3DModels">([\s\S]*?)<\/script>/)?.[1];
    if (!listing) return null;
    const entry = JSON.parse(listing)[id];
    if (!entry) return null;
    const dimensions = [entry.width ?? null, null, entry.depth ?? null];
    return {file:'assets/exterior/'+id+'.glb', exterior:true, dimensions, needsBranding:entry.needsBranding};
  }
  const tag = id => html.match(new RegExp('<script id="'+id+'"[^>]*>'))?.[0];
  const attr = (element, name) => element?.match(new RegExp(' data-'+name+'="([^"]+)"'))?.[1];
  const source = tag(model === '1' ? 'modelFirst' : 'm'+model+'data');
  const salt = attr(model === '1' ? tag('model') : source,'salt');
  const iv = attr(source,'iv');
  const file = attr(source,'path')?.split('?')[0];
  if (!salt || !iv || !/^assets\/[A-Za-z0-9_-]+\.bin$/.test(file || '')) return null;
  return {salt,iv,file};
}

async function locateAsset(file) {
  try {
    return {file,stat:await fs.stat(file),packed:false};
  } catch (error) {
    if (error.code !== 'ENOENT' || !/(?:^|\/)assets\/(?:exterior\/\d{4}|diversos\/2050-novo-3d)\.glb$/.test(file)) throw error;
    const packedFile = file+'.br';
    return {file:packedFile,stat:await fs.stat(packedFile),packed:true};
  }
}

async function readModel(source, root, password) {
  const file = path.join(root,source.file);
  if (source.exterior || source.packed) {
    const asset = await locateAsset(file);
    const data = await fs.readFile(asset.file);
    return asset.packed ? unpackGlb(data,{maxOutputLength:100*1024*1024}) : data;
  }
  const data = await fs.readFile(file);
  if (!source.salt) return data;
  const key = await deriveKey(password,Buffer.from(source.salt,'base64'),250000,32,'sha256');
  const decipher = crypto.createDecipheriv('aes-256-gcm',key,Buffer.from(source.iv,'base64'));
  decipher.setAuthTag(data.subarray(-16));
  const plain = Buffer.concat([decipher.update(data.subarray(0,-16)),decipher.final()]);
  return plain[0] === 31 && plain[1] === 139 ? unzip(plain,{maxOutputLength:100*1024*1024}) : plain;
}

function sharedPage(html, model, expires, source, {colors, custom=false, paletteVersion=1, showPrice=false, deviceLimit=0}={}) {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match=>match[1]);
  const library = scripts.find(s=>s.includes('window.__emc3d={'));
  const libraryEnd = library.indexOf(';',library.indexOf('window.__emc3d={'));
  const libraryCode = library.slice(0,libraryEnd+1)+'})();';
  const dimensions = scripts.find(s=>s.includes('window.emcAddDimensions=(num,object'));
  const start = scripts.find(s=>s.includes('function standaloneStart('));
  let viewer = start.slice(start.indexOf('async function standaloneStart('),start.indexOf('\nfunction showShareLink('));
  if (babyModels.has(model)) {
    // Match the Diversos catalog studio defaults, rather than the generic share lighting.
    viewer = viewer.replace('0x96a0ac,1.1','0x96a0ac,0.22')
      .replace('0xfff7e7,2','0xfff7e7,0.38')
      .replace('scene.environmentIntensity=1.15','scene.environmentIntensity=0.2065')
      .replace('light.position.set(max*1.6,max*2.2,max*1.4);light.castShadow=true','light.position.set(5,8,4);light.castShadow=false')
      .replace('camera.position.set(max*1.25,max*.9,max*1.7)','camera.position.set(max*1.1,max*.8,max*1.3)')
      .replace('const camera=new T.mt', `const seen=new Set();model.traverse(o=>{if(!o.isMesh)return;for(const mat of [o.material].flat()){if(!mat?.color||seen.has(mat))continue;seen.add(mat);const h=mat.color.getHSL({});if(h.s<.2)continue;const hue=h.h*360;const factor=hue>=45&&hue<75?.71:hue>=165&&hue<255?.68:1;mat.color.setHSL(h.h,h.s,Math.min(1,h.l*factor));}});const camera=new T.mt`);
  }
  const trampoline = model.startsWith('tramp');
  const adjustments = trampoline ? scripts.find(s=>s.includes('window.emcTrampolineMetal = function')) : '';
  const gray = trampoline ? adjustments.match(/window\.emcLightenTrampolineGray = [\s\S]*?\n\};/)[0] : '';
  const metal = trampoline ? adjustments.match(/window\.emcTrampolineMetal = [\s\S]*?\n\};/)[0] : '';
  const number = /^\d+$/.test(model) ? Number(model) : model;
  const baby = babyModels.has(model);
  const title = source.title ?? (source.exterior ? 'Área Externa • Modelo '+model.slice(3) : trampoline ? 'Trampolim Modelo '+model.slice(5) : model === 'cama2m' ? 'Cama elástica 2 m' : 'Playground Modelo '+model);
  let branding = '';
  if (source.needsBranding) {
    const browser = scripts.find(script=>script.includes('let boardLogo;'));
    branding = browser.slice(browser.indexOf('let boardLogo;'),browser.indexOf('  function disposeScene('))
      .replace("'assets/exterior/placa-logo-emc.png'", "location.pathname.replace(/\\/$/,'')+'/placa-logo-emc.png'");
  }
  const modelDimensions = baby ? [2, 1.8, 1.7] : source.dimensions;
  const extraArgs = source.exterior || source.decoder
    ? ', '+JSON.stringify(modelDimensions ?? null)+", {decoder:route+'/meshopt_decoder.js'"+(source.needsBranding ? ', brandBoard:brandInformationBoard' : '')+(source.uvModel ? ', uvModel:'+JSON.stringify(source.uvModel) : '')+'}'
    : ', '+JSON.stringify(baby ? modelDimensions : null)+', {colors:'+JSON.stringify(colors ?? null)+',paletteVersion:'+JSON.stringify(paletteVersion)+'}';
  const call = `const expiresAt=${expires === null ? 'null' : expires*1000};
const checkClassic=${Boolean(custom && colors)};
function expire(){
 if(expiresAt===null||Date.now()<expiresAt)return;
 document.getElementById('stage')?.remove();
 document.getElementById('toolbar')?.remove();
 const notice=document.getElementById('notice');
 notice.textContent='Link expirado. Peça um novo compartilhamento ao vendedor.';
}
if(expiresAt!==null) setTimeout(expire,Math.max(0,expiresAt-Date.now()));
if(checkClassic) {
 const timer=setInterval(async()=>{
  if(Date.now()>=expiresAt){clearInterval(timer);return;}
  if(document.visibilityState!=='visible')return;
  try{
   const res=await fetch(location.pathname+'/cores',{cache:'no-store'});
   if(res.ok && (await res.json()).classic) location.reload();
  }catch {}
 },15000);
}
document.addEventListener('visibilitychange',expire);
async function openSharedModel(){
 if(expiresAt!==null&&Date.now()>=expiresAt){expire();return;}
 const route=location.pathname.replace(/\\/$/,'');
 const notice=document.getElementById('notice');
 try{
  if (${expires !== null && requiresBinding(model,custom,deviceLimit)}) {
   const claim=()=>fetch(route+'/vincular',{method:'POST',headers:{'X-EMC-Share':'1'},cache:'no-store'});
   const access=navigator.locks ? await navigator.locks.request(route,claim) : await claim();
   if(!access.ok){notice.textContent=await access.text();return;}
  }
  if(expiresAt!==null&&Date.now()>=expiresAt){expire();return;}
  standaloneStart(${JSON.stringify(number)},window.emcLightenTrampolineGray,window.emcTrampolineMetal,route+'/modelo.glb'${extraArgs});
 }catch{
  notice.textContent='Não foi possível abrir o passeio. Tente novamente.';
 }
}
if(document.visibilityState==='visible') openSharedModel();
else {
 const onVisible=()=>{
  if(document.visibilityState!=='visible')return;
  document.removeEventListener('visibilitychange',onVisible);
  openSharedModel();
 };
 document.addEventListener('visibilitychange',onVisible);
}`;
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>${title}</title><style>
*{box-sizing:border-box}body{margin:0;background:#e8edf2;font:16px system-ui,sans-serif;color:#243746}
header{position:absolute;inset:0 0 auto;z-index:2;padding:14px 18px;background:#152131;color:white;font-weight:700}header small{display:block;margin-top:4px;color:#bbf122;font-size:16px}
#stage{position:absolute;inset:0;overflow:hidden}canvas{display:block;touch-action:none}
#toolbar{position:absolute;z-index:2;display:flex;gap:.45rem;bottom:calc(16px + env(safe-area-inset-bottom,0px));left:50%;transform:translateX(-50%)}
#toolbar button{background:#263c49;color:white;border:0;border-radius:8px;padding:12px 16px;font:600 14px system-ui;white-space:nowrap}
#notice{position:absolute;z-index:1;inset:auto 12px 70px;text-align:center;pointer-events:none;font-size:14px}</style></head>
<body><header>${title}${showPrice && source.price ? '<small>'+source.price+'</small>' : ''}</header><main id="stage"></main><p id="notice" role="status">Carregando 3D…</p><div id="toolbar"></div>
<script src="/model-colors.js?v=diversos-lagares3-uv-1"></script><script>${libraryCode}</script><script>${dimensions}</script><script>${gray}\n${metal}\n${branding}\n${viewer}\n${call}</script></body></html>`;
}

function createShareHandler({root,password,authorized,canOpenModel,canSharePrice,isAdmin,saleModel}) {
  let secret;
  const getSecret = () => secret ??= readShareKey(path.join(path.dirname(root),'.env.share-key'));
  const bindings = path.join(path.dirname(root),'.env.share-bindings');
  let nextCleanup = 0;
  return async function sharedRequest(req,res,pathname) {
    const issuing = pathname === '/api/share';
    const historyPage = pathname === '/admin/3d-personalizados';
    const historyApi = pathname === '/api/admin/3d-personalizados';
    const reset = resetColors.exec(pathname);
    const sale = saleViewer.exec(pathname);
    if (!issuing && !historyPage && !historyApi && !reset && !sale && !pathname.startsWith('/compartilhado/')) return false;
    try {
      if (historyPage || historyApi || reset) {
        if (!isAdmin(req)) return message(res,403,'Acesso restrito ao Admin.');
        if (req.method !== (reset ? 'POST' : 'GET')) return message(res,405,'Método não permitido.');
        if (historyPage) {
          const html=await fs.readFile(path.join(root,'historico-cores.html'));
          return message(res,200,html,'text/html; charset=utf-8');
        }
        if (reset) {
          if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) return message(res,403,'Origem inválida.');
          const record=await colorHistory.reset(reset[1]);
          if (!record) return message(res,404,'Link inexistente ou expirado.');
          return message(res,200,JSON.stringify(record),'application/json');
        }
        return message(res,200,JSON.stringify(await colorHistory.list()),'application/json');
      }
      if (sale) {
        if (req.method !== 'GET') return message(res,405,'Método não permitido.');
        const item=await saleModel(req,sale[1],sale[2]);
        if (!item) return message(res,404,'Modelo da venda indisponível.');
        const html=await fs.readFile(path.join(root,'index.html'),'utf8');
        const source=modelSource(html,item.colorModel);
        if (!source) return message(res,404,'Modelo indisponível.');
        if (sale[3]) return message(res,200,await readModel(source,root,password),'model/gltf-binary');
        return message(res,200,sharedPage(html,item.colorModel,null,source,{colors:item.colors,paletteVersion:item.paletteVersion}),'text/html; charset=utf-8');
      }
      if (issuing) {
        if (req.method !== 'POST') return message(res,405,'Método não permitido.');
        if (!authorized(req)) return message(res,401,'Entre no catálogo para compartilhar.');
        if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) {
          return message(res,403,'Origem inválida.');
        }
        let body = '';
        for await (const part of req) {
          body += part;
          if (body.length>8192) return message(res,413,'Solicitação grande demais.');
        }
        let request;
        try { request = JSON.parse(body); } catch {}
        const model = request?.model;
        const custom = request?.colors !== undefined;
        const admin = isAdmin(req);
        const requestedLimit = request?.deviceLimit;
        if (requestedLimit !== undefined && !admin) {
          return message(res,403,'Somente o Admin pode escolher a quantidade de aparelhos.');
        }
        const deviceLimit = requestedLimit === undefined && admin ? 1 : requestedLimit;
        if (deviceLimit !== undefined) {
          if (!Number.isInteger(deviceLimit) || deviceLimit < 1 || deviceLimit > 100) {
            return message(res,400,'Escolha um número de aparelhos entre 1 e 100.');
          }
        }
        const showPrice = request?.showPrice === true;
        const colors = custom ? palettes.normalize(request.colors) : null;
        if (custom && !admin) return message(res,403,'Somente o Admin pode compartilhar cores personalizadas.');
        if (custom && (!colors || !palettes.productForModel(model))) return message(res,400,'Modelo ou cores inválidas.');
        const html = await fs.readFile(path.join(root,'index.html'),'utf8');
        const source = typeof model === 'string' && modelPattern.test(model) ? modelSource(html,model) : null;
        if (!source) {
          return message(res,404,'Modelo indisponível.');
        }
        if (!await canOpenModel(req,model)) return message(res,403,'Este brinquedo precisa de liberação do administrador.');
        if (showPrice && (custom || !source.price)) return message(res,400,'Preço indisponível para este link.');
        if (showPrice && !await canSharePrice(req)) return message(res,403,'Seu perfil não pode compartilhar preços.');
        if (source.exterior || source.decoder || source.packed) {
          const asset = await locateAsset(path.join(root,source.file)).catch(error => {
            if (error.code !== 'ENOENT') throw error;
            return null;
          });
          if (!asset?.stat.isFile()) return message(res,404,'Modelo indisponível.');
        }
        const expires = Math.floor(Date.now()/1000)+(custom ? customLifetime : lifetime);
        const nonce = crypto.randomBytes(16).toString('hex');
        const payload = model+'.'+expires+'.'+nonce+(custom ? '.c' : showPrice ? '.p' : '')+(deviceLimit ? '.d'+deviceLimit : '');
        const token = payload+'.'+signature(await getSecret(),payload);
        const link = '/compartilhado/'+token;
        if (custom) await colorHistory.create({nonce,model,colors,paletteVersion:palettes.version,expires,path:link,createdAt:new Date().toISOString()});
        return message(res,201,JSON.stringify({path:link,expires}),'application/json');
      }
      const [, , token, action, extra] = pathname.split('/');
      const match = tokenPattern.exec(token);
      const exteriorAsset = action === 'meshopt_decoder.js' || action === 'placa-logo-emc.png';
      if (!match || extra !== undefined || (action && action !== 'modelo.glb' && action !== 'vincular' && action !== 'cores' && !exteriorAsset) ||
          !modelPattern.test(match[1]) || (exteriorAsset && !match[1].startsWith('ext') && !(lagaresModels.has(match[1]) && action==='meshopt_decoder.js'))) {
        return message(res,404,'Link inválido.');
      }
      const claiming = action === 'vincular';
      if (req.method !== (claiming ? 'POST' : 'GET')) return message(res,405,'Método não permitido.');
      const [,model,expires,nonce,option,limitSegment,mac] = match;
      const deviceLimit = limitSegment ? Number(limitSegment.slice(2)) : 0;
      const custom = option === '.c';
      const expected = signature(await getSecret(),model+'.'+expires+'.'+nonce+(option || '')+(limitSegment || ''));
      if (!crypto.timingSafeEqual(Buffer.from(mac,'hex'),Buffer.from(expected,'hex'))) {
        return message(res,404,'Link inválido.');
      }
      if (Date.now() >= Number(expires)*1000) {
        return message(res,410,'Link expirado. Peça um novo compartilhamento ao vendedor.');
      }
      const record = custom ? await colorHistory.read(nonce) : null;
      if (custom && (!record || record.model!==model || String(record.expires)!==expires)) return message(res,404,'Link inválido.');
      // The signed, unexpired share grants access to this model only.
      // Account permissions are enforced when issuing the link, not when redeeming it.
      if (requiresBinding(model,custom,deviceLimit)) {
        const bindingPath = path.join(bindings,expires+'.'+nonce);
        const slots = await getDeviceSlots(bindingPath,deviceLimit);
        const device = readDevice(req);
        const matches = device && slots.some(slot => slot.value === deviceDigest(device));
        const fullMessage = deviceLimit ? deviceLimitReached : blocked;
        if (!matches && slots.every(slot => slot.value !== null)) return message(res,403,fullMessage);
        if (claiming) {
          if (req.headers['x-emc-share'] !== '1' ||
              (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host)) {
            return message(res,403,'Origem inválida.');
          }
          if (matches) return message(res,204,'');
          await fs.mkdir(bindings,{recursive:true,mode:0o700});
          const now = Math.floor(Date.now()/1000);
          if (now >= Number(expires)) return message(res,410,'Link expirado. Peça um novo compartilhamento ao vendedor.');
          if (now >= nextCleanup) {
            nextCleanup = now+86400;
            void removeExpiredBindings(bindings,now).catch(error=>console.error('Falha ao limpar vínculos vencidos:',error.message));
          }
          const newDevice = crypto.randomBytes(32).toString('hex');
          if (!await claimDeviceSlot(slots,newDevice)) return message(res,403,fullMessage);
          const secure = req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https';
          res.setHeader('Set-Cookie',deviceCookie+'='+newDevice+'; Path=/compartilhado/'+token+
            '; Max-Age='+(Number(expires)-now)+'; HttpOnly; SameSite=Lax'+(secure ? '; Secure' : ''));
          return message(res,204,'');
        }
        if (action && !matches) return message(res,403,'Abra o link do passeio para acessar o modelo.');
      } else if (claiming) {
        return message(res,405,'Método não permitido.');
      }
      if (action==='cores') {
        if (!record) return message(res,404,'Link inválido.');
        return message(res,200,JSON.stringify({classic:Boolean(record.resetAt)}),'application/json');
      }
      const html = await fs.readFile(path.join(root,'index.html'),'utf8');
      const source = modelSource(html,model);
      if (!source) return message(res,404,'Modelo indisponível.');
      if (exteriorAsset) {
        if (action === 'placa-logo-emc.png' && !source.needsBranding) return message(res,404,'Arquivo indisponível.');
        const file = action === 'meshopt_decoder.js' ? 'assets/vendor/meshopt_decoder.js' : 'assets/exterior/placa-logo-emc.png';
        const data = await fs.readFile(path.join(root,file));
        if (Date.now() >= Number(expires)*1000) return message(res,410,'Link expirado.');
        return message(res,200,data,action === 'meshopt_decoder.js' ? 'text/javascript; charset=utf-8' : 'image/png');
      }
      if (action) {
        const modelData = await readModel(source,root,password);
        if (Date.now() >= Number(expires)*1000) {
          return message(res,410,'Link expirado. Peça um novo compartilhamento ao vendedor.');
        }
        return message(res,200,modelData,'model/gltf-binary');
      }
      return message(res,200,sharedPage(html,model,Number(expires),source,{colors:record?.resetAt?null:record?.colors,custom,paletteVersion:record?.paletteVersion,showPrice:option==='.p',deviceLimit}),'text/html; charset=utf-8');
    } catch (error) {
      console.error('Falha ao compartilhar modelo:',error.message);
      return message(res,500,'Não foi possível abrir o compartilhamento.');
    }
  };
}

module.exports = {createShareHandler,modelSource,readModel,locateAsset};
