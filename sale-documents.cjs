'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const chunkSize=512*1024;
const maxFile=8*1024*1024;
const maxTotal=24*1024*1024;
const draftAge=6*60*60*1000;

function fail(status,message) {
  throw Object.assign(new Error(message),{status});
}

function fileType(buffer) {
  if (buffer.subarray(0,5).toString()==='%PDF-') return ['application/pdf','pdf'];
  if (buffer.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))) return ['image/png','png'];
  if (buffer.subarray(0,3).equals(Buffer.from('ffd8ff','hex'))) return ['image/jpeg','jpg'];
  if (buffer.subarray(0,4).toString()==='RIFF' && buffer.subarray(8,12).toString()==='WEBP') return ['image/webp','webp'];
  return [];
}

function createSaleDocuments(directory) {
  let keyPromise;
  const draftRoot = path.join(directory,'sales-drafts');
  const finalRoot = path.join(directory,'sales-documents');
  const draft = (owner,requestId)=>path.join(draftRoot,owner,requestId);
  const saleDir = id=>path.join(finalRoot,id);

  async function loadKey() {
    const file=path.join(directory,'sales-key');
    await fs.mkdir(directory,{recursive:true,mode:0o700});
    try {await fs.writeFile(file,crypto.randomBytes(32),{mode:0o600,flag:'wx'});}
    catch (error) {if (error.code!=='EEXIST') throw error;}
    const value=await fs.readFile(file);
    if (value.length!==32) throw Error('Chave de vendas inválida.');
    return value;
  }

  function key() {
    if (!keyPromise) keyPromise=loadKey().catch(error=>{keyPromise=undefined;throw error;});
    return keyPromise;
  }

  async function seal(bytes,context) {
    const iv=crypto.randomBytes(12);
    const cipher=crypto.createCipheriv('aes-256-gcm',await key(),iv);
    cipher.setAAD(Buffer.from(context));
    const encrypted=Buffer.concat([cipher.update(bytes),cipher.final()]);
    return Buffer.concat([iv,cipher.getAuthTag(),encrypted]);
  }

  async function open(bytes,context) {
    const decipher=crypto.createDecipheriv('aes-256-gcm',await key(),bytes.subarray(0,12));
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(bytes.subarray(12,28));
    return Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]);
  }

  async function readChunk(req) {
    if ((req.headers['content-type']||'').toLowerCase()!=='application/octet-stream') fail(415,'Formato de envio inválido.');
    let size=0;
    const buffers=[];
    for await (const bytes of req) {
      size+=bytes.length;
      if (size>chunkSize) fail(413,'Parte do anexo acima do limite.');
      buffers.push(bytes);
    }
    if (!size) fail(400,'Arquivo vazio.');
    return Buffer.concat(buffers);
  }

  async function writeChunk(owner,requestId,slot,index,bytes) {
    const home=path.join(draftRoot,owner), folder=draft(owner,requestId);
    await fs.mkdir(home,{recursive:true,mode:0o700});
    let openDrafts=0;
    for (const entry of await fs.readdir(home,{withFileTypes:true})) {
      if (!entry.isDirectory()||entry.name===requestId) continue;
      const current=path.join(home,entry.name);
      const modified=(await fs.stat(current)).mtimeMs;
      if (Date.now()-modified>draftAge) await fs.rm(current,{recursive:true,force:true});
      else openDrafts++;
    }
    if (openDrafts>=4) {
      const existing=await fs.stat(folder).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
      if(!existing)fail(429,'Há anexos de outros envios em andamento. Tente novamente mais tarde.');
    }
    await fs.mkdir(folder,{recursive:true,mode:0o700});
    const name=slot+'-'+index;
    await fs.writeFile(path.join(folder,name),await seal(bytes,[owner,requestId,name].join(':')),{mode:0o600});
    const now=new Date();
    await fs.utimes(folder,now,now);
  }

  function validate(manifest) {
    if (!Array.isArray(manifest)||manifest.length>6) fail(400,'Envie até um comprovante e cinco fotos.');
    const seen=new Set();
    let total=0;
    return manifest.map(item=>{
      const {slot,bytes}=item || {};
      if (!Number.isInteger(slot)||slot<0||slot>5||seen.has(slot)||!Number.isInteger(bytes)||bytes<1||bytes>maxFile) {
        fail(400,'Confira os anexos. Cada arquivo deve ter até 8 MB.');
      }
      seen.add(slot);
      total+=bytes;
      if(total>maxTotal)fail(413,'Os anexos juntos devem ter até 24 MB.');
      const src=typeof item.name==='string'?item.name.replace(/[\u0000-\u001f\u007f]/g,'').trim():'';
      return {slot,bytes,name:src.slice(0,140)};
    });
  }

  async function collect(owner,requestId,manifest,saleId) {
    if (!manifest.length) return [];
    const folder=saleDir(saleId);
    await fs.mkdir(folder,{recursive:true,mode:0o700});
    const documents=[];
    for (const {slot,bytes,name} of manifest) {
      const parts=[];
      for (let index=0;index<Math.ceil(bytes/chunkSize);index++) {
        const chunk=slot+'-'+index;
        const encoded=await fs.readFile(path.join(draft(owner,requestId),chunk)).catch(error=>{
          if (error.code==='ENOENT') fail(400,'O anexo está incompleto. Envie os arquivos novamente.');
          throw error;
        });
        const piece=await open(encoded,[owner,requestId,chunk].join(':'));
        if (piece.length!==Math.min(chunkSize,bytes-index*chunkSize)) fail(400,'O tamanho do anexo não confere.');
        parts.push(piece);
      }
      const content=Buffer.concat(parts,bytes);
      const [mime,extension]=fileType(content);
      if (!mime || (slot!==0 && !mime.startsWith('image/'))) {
        fail(400,slot===0?'O comprovante deve ser um PDF, JPEG, PNG ou WebP.':'As fotos devem ser JPEG, PNG ou WebP.');
      }
      const filename=(slot===0?'comprovante-endereco':'foto-local-'+slot)+'.'+extension;
      await fs.writeFile(path.join(folder,String(slot)),await seal(content,saleId+':document:'+slot),{mode:0o600,flag:'wx'});
      documents.push({slot,bytes,name:name||filename,mime,filename});
    }
    return documents;
  }

  async function details(saleId,data) {
    if (!Object.values(data).some(Boolean)) return undefined;
    return (await seal(Buffer.from(JSON.stringify(data)),saleId+':client')).toString('base64');
  }

  async function publicSale(record) {
    const {privateDetails,requestId,...result}=record;
    if (privateDetails) {
      const plain=await open(Buffer.from(privateDetails,'base64'),record.id+':client');
      result.client=JSON.parse(plain.toString('utf8'));
    }
    return result;
  }

  return {
    readChunk,writeChunk,validate,collect,details,publicSale,
    discardDraft:(owner,id)=>fs.rm(draft(owner,id),{recursive:true,force:true}),
    discardSale:id=>fs.rm(saleDir(id),{recursive:true,force:true}),
    async readDocument(id,slot) {
      return open(await fs.readFile(path.join(saleDir(id),String(slot))),id+':document:'+slot);
    },
  };
}

module.exports={createSaleDocuments,fileType};
