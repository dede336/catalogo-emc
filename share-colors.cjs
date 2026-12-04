'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {randomUUID} = require('node:crypto');

const directory = () => path.join(os.homedir(), '.config','catalogo-emc','shared-colors');
const recordName = /^[a-f0-9]{32}\.json$/;

async function read(nonce) {
  try {
    return JSON.parse(await fs.readFile(path.join(directory(),nonce+'.json'),'utf8'));
  } catch (error) {
    if (error.code==='ENOENT') return null;
    throw error;
  }
}

async function create(record) {
  const dir = directory();
  await fs.mkdir(dir,{recursive:true,mode:0o700});
  await write(record);
}

async function list() {
  const files = await fs.readdir(directory()).catch(error => {
    if (error.code==='ENOENT') return [];
    throw error;
  });
  const records = await Promise.all(files.filter(file=>recordName.test(file)).map(file=>read(file.slice(0,-5))));
  return records.filter(Boolean).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
}

async function reset(nonce) {
  const record = await read(nonce);
  if (!record || record.expires*1000<=Date.now()) return null;
  if (record.resetAt) return record;
  record.resetAt = new Date().toISOString();
  await write(record);
  return record;
}

async function write(record) {
  const target = path.join(directory(),record.nonce+'.json');
  const temporary = target+'.'+randomUUID()+'.tmp';
  try {
    await fs.writeFile(temporary,JSON.stringify(record),{flag:'wx',mode:0o600});
    await fs.rename(temporary,target);
  } finally {
    await fs.rm(temporary,{force:true}).catch(()=>{});
  }
}

module.exports = {create,read,list,reset};
