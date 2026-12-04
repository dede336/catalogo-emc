'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const {validCpf} = require('./accounts.cjs');
const palettes = require('./public/model-colors.js');
const {createSaleDocuments} = require('./sale-documents.cjs');
const {quotePage} = require('./sale-quote.cjs');
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const noStore = {'Cache-Control':'no-store'};

function send(res,status,value) {
  res.writeHead(status,{...noStore,'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify(value));
}

function fail(status,message) {
  throw Object.assign(new Error(message),{status});
}

function checkOrigin(req) {
  if (req.headers.origin) {
    let host;
    try {host=new URL(req.headers.origin).host;} catch {}
    if (host!==req.headers.host) fail(403,'Origem inválida.');
  }
}

async function readJson(req) {
  if ((req.headers['content-type']||'').split(';')[0].trim().toLowerCase()!=='application/json') {
    fail(415,'Formato de dados inválido.');
  }
  checkOrigin(req);
  let bytes=0;
  const chunks=[];
  for await (const chunk of req) {
    bytes+=chunk.length;
    if (bytes>16384) fail(413,'Solicitação acima do limite.');
    chunks.push(chunk);
  }
  try {
    const parsed=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!parsed || typeof parsed!=='object' || Array.isArray(parsed)) throw Error();
    return parsed;
  } catch {fail(400,'Dados da venda inválidos.');}
}

function cardImages(card) {
  const image=card.match(/<img\b[^>]*>/i)?.[0] || '';
  const attribute=name=>image.match(new RegExp('\\s'+name+'="([^"]+)"','i'))?.[1];
  const first=attribute('data-emc-src') || attribute('src');
  const second=attribute('data-alternate') || attribute('data-lote-alt');
  const assets= /^\/?assets\/(?:[a-z0-9_-]+\/)*[a-z0-9_.-]+\.(?:png|webp|jpe?g)$/i;
  return [...new Set([first,second].filter(value=>value && assets.test(value)))].map(value=>'/'+value.replace(/^\//,''));
}

function catalogProducts(html,access,{includeImages=false,includeUnpriced=false}={}) {
  const products=new Map();
  const patterns=[
    [/\bid="abrirModelo(\d+)"/,'play-','Playground Modelo '],
    [/\bdata-lote="tramp(\d+)"/,'tramp-','Trampolim Modelo '],
    [/\bdata-ext="(\d+)"/,'ext-','Área Externa Modelo '],
  ];
  for (const [,attributes,card] of html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) {
    const amount=card.match(/class="emc-card-price">R\$\s*(\d{1,3}(?:\.\d{3})*,\d{2})<\/span>/)?.[1];
    if (!amount && !includeUnpriced) continue;
    const priceCents=amount ? Number(amount.replace(/[.,]/g,'')) : null;
    const productDetails=includeImages?{priceCents,images:cardImages(card)}:{priceCents};
    for (const [pattern,prefix,label] of patterns) {
      const number=attributes.match(pattern)?.[1];
      if (number) products.set(prefix+number,{id:prefix+number,name:label+number,...productDetails});
    }
    if (/\bid="abrirCama2m"/.test(attributes)) {
      products.set('cama-2m',{id:'cama-2m',name:'Cama elástica 2 m',...productDetails});
    }
    if (/\bdata-diversos-product="playground-baby"/.test(attributes) &&
        (access.admin || access.products.includes('playground-baby'))) {
      products.set('diversos-playground-baby',{id:'diversos-playground-baby',name:'Playground Baby',...productDetails});
    }
  }
  return products;
}

function createSalesHandler({root,accounts,directory=path.join(os.homedir(),'.config','catalogo-emc')}) {
  const file=path.join(directory,'sales.json');
  const documents=createSaleDocuments(directory);
  let queue=Promise.resolve();

  async function load() {
    try {
      const records=JSON.parse(await fs.readFile(file,'utf8'));
      if (!Array.isArray(records)) throw Error('Formato de vendas inválido.');
      return records;
    } catch (error) {
      if (error.code==='ENOENT') return [];
      throw error;
    }
  }

  function serialize(action) {
    const work=queue.then(action);
    queue=work.catch(()=>{});
    return work;
  }

  function change(update) {
    return serialize(async()=>{
      const records=await load();
      const result=await update(records);
      await fs.mkdir(directory,{recursive:true,mode:0o700});
      const temp=file+'.'+crypto.randomBytes(8).toString('hex')+'.tmp';
      try {
        await fs.writeFile(temp,JSON.stringify(records),{flag:'wx',mode:0o600});
        await fs.rename(temp,file);
      } finally {
        await fs.rm(temp,{force:true}).catch(()=>{});
      }
      return result;
    });
  }

  async function allowedProducts(req,options) {
    const [html,access]=await Promise.all([fs.readFile(path.join(root,'index.html'),'utf8'),accounts.diversosAccess(req)]);
    return catalogProducts(html,access,options);
  }

  async function create(req,res,current) {
    const data=await readJson(req);
    if (typeof data.requestId!=='string' || !uuid.test(data.requestId)) fail(400,'Reabra o formulário de venda e tente novamente.');
    const sellerName=await accounts.salesName(current);
    if (!sellerName) fail(403,'Conta EMC ativa necessária.');
    const duplicate=sale=>sale.sellerId===current.id && sale.requestId===data.requestId;
    const prior=(await load()).find(duplicate);
    if (prior) return send(res,200,await documents.publicSale(prior));
    const customer=typeof data.customer==='string'?data.customer.trim():'';
    if (!customer || customer.length>150) fail(400,'Informe o nome do cliente.');
    if (!Array.isArray(data.items) || !data.items.length || data.items.length>40) fail(400,'Inclua de 1 a 40 itens na venda.');
    const kind=data.kind ?? 'sale';
    if (!['sale','quote'].includes(kind)) fail(400,'Tipo de documento inválido.');
    const client = {
      cpf: typeof data.cpf==='string'?data.cpf.trim():'',
      email: typeof data.email==='string'?data.email.trim():'',
      installationAddress: typeof data.installationAddress==='string'?data.installationAddress.trim():'',
    };
    if (client.cpf && (!/^[\d.\s-]+$/.test(client.cpf) || !validCpf(client.cpf.replace(/\D/g,'')))) fail(400,'Informe um CPF válido.');
    client.cpf=client.cpf.replace(/\D/g,'');
    if (client.email && (client.email.length>254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(client.email))) fail(400,'Informe um e-mail válido.');
    if (client.installationAddress.length>300) fail(400,'Use até 300 caracteres no endereço da instalação.');
    const manifest=documents.validate(data.attachments ?? []);
    const products=await allowedProducts(req), used=new Set();
    const items=data.items.map(line=>{
      const product=products.get(line?.productId), quantity=line?.quantity;
      if (!product || used.has(product.id) || !Number.isInteger(quantity) || quantity<1 || quantity>999) {
        fail(400,'Confira os modelos e as quantidades. Cada modelo pode aparecer uma vez.');
      }
      used.add(product.id);
      const item={...product,quantity,totalCents:product.priceCents*quantity};
      if (line.colors !== undefined) {
        if (current.role!=='admin') fail(403,'Somente o Admin pode salvar cores personalizadas.');
        const colors=palettes.normalize(line.colors);
        if (kind!=='sale' || !colors || palettes.productForModel(line.colorModel)!==product.id) {
          fail(400,'Confira o produto e as cores da venda.');
        }
        item.colors=colors;
        item.paletteVersion=palettes.version;
        item.colorModel=line.colorModel;
      }
      return item;
    });
    let sale, newId;
    try {
      sale=await change(async records=>{
        const existing=records.find(duplicate);
        if (existing) return existing;
        newId=crypto.randomUUID();
        const record={
          number:records.length+1,id:newId,requestId:data.requestId,customer,sellerId:current.id,sellerName,
          items,totalCents:items.reduce((total,line)=>total+line.totalCents,0),kind,status:kind==='quote'?'quoted':'pending',createdAt:new Date().toISOString(),
          privateDetails:await documents.details(newId,client),
          attachments:await documents.collect(current.id,data.requestId,manifest,newId),
        };
        records.push(record);
        return record;
      });
    } catch (error) {
      if(newId)await documents.discardSale(newId).catch(()=>{});
      throw error;
    }
    if (manifest.length) await serialize(()=>documents.discardDraft(current.id,data.requestId)).catch(()=>{});
    send(res,201,await documents.publicSale(sale));
  }

  async function saleModel(req,saleId,productId) {
    const current=await accounts.profile(req);
    if (!current?.canSell && current?.emcRole!=='producao') return null;
    const sale=(await load()).find(s=>s.id===saleId && s.kind!=='quote');
    if (!sale) return null;
    const allowed=current.role==='admin' || (current.emcRole==='producao' ? sale.status==='approved' : sale.sellerId===current.id);
    return allowed ? sale.items.find(item=>item.id===productId && item.colors) : null;
  }

  async function salesRequest(req,res,pathname) {
    const approval=pathname.match(/^\/api\/sales\/([a-f0-9-]{36})\/approve$/);
    const upload=pathname.match(/^\/api\/sales\/uploads\/([a-f0-9-]{36})\/([0-5])\/([0-9]|1[0-5])$/);
    const download=pathname.match(/^\/api\/sales\/([a-f0-9-]{36})\/attachments\/([0-5])$/);
    const quote=pathname.match(/^\/vendas\/orcamento\/([a-f0-9-]{36})$/);
    const page=['/vendas','/vendas.html','/producao-vendas.html'].includes(pathname);
    if (!page && !quote && pathname!=='/api/sales' && pathname!=='/api/sales/products' && !approval && !upload && !download) return false;
    try {
      const current=await accounts.profile(req);
      if (current?.emcRole==='producao') {
        if (page && ['GET','HEAD'].includes(req.method)) {
          const html=await fs.readFile(path.join(root,'producao-vendas.html'));
          res.writeHead(200,{...noStore,'Content-Type':'text/html; charset=utf-8'}).end(req.method==='HEAD'?undefined:html);
          return true;
        }
        if (pathname==='/api/sales' && req.method==='GET') {
          const sales=(await load()).filter(sale=>sale.kind!=='quote' && sale.status==='approved').reverse()
            .map(({id:saleId,number,createdAt,items})=>({number,createdAt,items:items.map(({id,name,quantity,colors})=>({
              id,name,quantity,modelUrl:colors?'/vendas/3d/'+saleId+'/'+id:undefined
            }))}));
          send(res,200,{sales});
          return true;
        }
      }
      if (!current?.canSell) {
        if ((page||quote) && ['GET','HEAD'].includes(req.method)) res.writeHead(303,{...noStore,Location:'/conta'}).end();
        else send(res,current?403:401,{message:'Acesso de Venda ou Admin necessário.'});
        return true;
      }
      if (page && ['GET','HEAD'].includes(req.method)) {
        const html=await fs.readFile(path.join(root,'vendas.html'));
        res.writeHead(200,{...noStore,'Content-Type':'text/html; charset=utf-8'}).end(req.method==='HEAD'?undefined:html);
      } else if (quote && ['GET','HEAD'].includes(req.method)) {
        const sale=(await load()).find(item=>item.id===quote[1] && item.kind==='quote' &&
          (current.role==='admin'||item.sellerId===current.id));
        if(!sale)fail(404,'Orçamento não encontrado.');
        const [record,products]=await Promise.all([documents.publicSale(sale),allowedProducts(req,{includeImages:true})]);
        const html=quotePage(record,products);
        res.writeHead(200,{...noStore,'Content-Type':'text/html; charset=utf-8'}).end(req.method==='HEAD'?undefined:html);
      } else if (pathname==='/api/sales/products' && req.method==='GET') {
        send(res,200,{products:[...(await allowedProducts(req)).values()]});
      } else if (pathname==='/api/sales' && req.method==='GET') {
        const sales=(await load()).filter(s=>current.role==='admin'||s.sellerId===current.id).reverse();
        send(res,200,{role:current.role,sales:await Promise.all(sales.map(documents.publicSale))});
      } else if(upload && req.method==='POST') {
        checkOrigin(req);
        const [,requestId,slot,part]=upload;
        if (!uuid.test(requestId)) fail(400,'Identificador de envio inválido.');
        if (!await accounts.salesName(current)) fail(403,'Conta EMC ativa necessária.');
        const bytes=await documents.readChunk(req);
        await serialize(async()=>{
          if ((await load()).some(s=>s.sellerId===current.id && s.requestId===requestId)) return;
          await documents.writeChunk(current.id,requestId,Number(slot),Number(part),bytes);
        });
        res.writeHead(204,noStore).end();
      } else if(download && ['GET','HEAD'].includes(req.method)) {
        const [,id,slot]=download;
        const sale=(await load()).find(s=>s.id===id && (current.role==='admin'||s.sellerId===current.id));
        const attachment=sale?.attachments?.find(document=>String(document.slot)===slot);
        if(!attachment) fail(404,'Anexo não encontrado.');
        const headers={...noStore,'Content-Type':attachment.mime,'Content-Length':attachment.bytes,
          'Content-Disposition':'attachment; filename="'+attachment.filename+'"','X-Content-Type-Options':'nosniff'};
        if(req.method==='HEAD') res.writeHead(200,headers).end();
        else {
          const bytes=await documents.readDocument(id,attachment.slot);
          res.writeHead(200,headers).end(bytes);
        }
      } else if (pathname==='/api/sales' && req.method==='POST') {
        await create(req,res,current);
      } else if (approval && req.method==='POST') {
        if (current.role!=='admin') fail(403,'Somente o administrador pode aprovar vendas.');
        await readJson(req);
        const sale=await change(records=>{
          const record=records.find(s=>s.id===approval[1]);
          if (!record || record.kind==='quote') fail(404,'Venda não encontrada.');
          if (record.status==='pending') {
            record.status='approved';
            record.approvedAt=new Date().toISOString();
          }
          return record;
        });
        send(res,200,await documents.publicSale(sale));
      } else fail(405,'Método não permitido.');
    } catch (error) {
      if (!error.status) console.error('Falha no sistema de vendas:',error.message);
      if (!res.destroyed) send(res,error.status||503,{message:error.status?error.message:'O sistema de vendas está indisponível.'});
    }
    return true;
  }
  return Object.assign(salesRequest,{saleModel});
}
module.exports={createSalesHandler,catalogProducts};
