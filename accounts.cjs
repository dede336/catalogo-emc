'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {promisify} = require('node:util');
const diversos = require('./diversos.cjs');

const scrypt = promisify(crypto.scrypt);
const ttl = 86_400_000;
const codeLifetime = 48 * 60 * 60 * 1000;
const emcRoles = new Set(['venda','producao']);
const emcRoleOf = account => account.emcRole ?? 'venda';
const usernamePattern = /^[a-z0-9][a-z0-9._-]{2,39}$/;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const normalize = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const digest = value => crypto.createHash('sha256').update(value).digest();
function validCpf(value) {
  if (!/^\d{11}$/.test(value) || /^(\d)\1+$/.test(value)) return false;
  const digits = [...value].map(Number);
  for (const length of [9,10]) {
    const total = digits.slice(0,length).reduce((sum,digit,i)=>sum+digit*(length+1-i),0);
    if ((total*10)%11%10 !== digits[length]) return false;
  }
  return true;
}
const random = bytes => crypto.randomBytes(bytes).toString('hex');
const same = (expected, received) => crypto.timingSafeEqual(expected, received);

function httpError(status, message, code) {
  return Object.assign(new Error(message), {status, code});
}

function json(res, status, data, headers = {}) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...headers});
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8192) throw httpError(413,'Dados maiores que o permitido.');
    chunks.push(chunk);
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error();
    return parsed;
  } catch {
    throw httpError(400,'Dados inválidos.');
  }
}

function createCatalogAccounts({password, directory = path.join(os.homedir(), '.config', 'catalogo-emc'), adminEmail}) {
  const file = path.join(directory,'accounts.json');
  const accountKey = crypto.scryptSync(password,'emc-account-session-v2',32);
  const adminPasswordHash = digest(password);
  const dummySalt = random(16);
  let configuredEmail = normalize(adminEmail || process.env.CATALOG_ADMIN_EMAIL);
  try {
    configuredEmail ||= normalize(fs.readFileSync(path.join(directory,'admin-email'),'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const attempts = new Map();
  let activeHashes = 0;
  let queue = Promise.resolve();

  function sign(value) {
    return crypto.createHmac('sha256',accountKey).update(value).digest();
  }

  function session(req) {
    const token = (req.headers.cookie || '').split(';').map(v=>v.trim())
      .find(v=>v.startsWith('emc_account='))?.slice('emc_account='.length);
    const match = token?.match(/^(\d{13}\.(admin|emc|space)\.([a-f0-9]{32}|admin)\.[a-f0-9]{32})\.([a-f0-9]{64})$/);
    if (!match || Number(match[1].split('.')[0]) <= Date.now() ||
        !same(sign(match[1]),Buffer.from(match[4],'hex'))) return null;
    return {role:match[2],id:match[3]};
  }

  function cookie(req, token, maxAge) {
    const secure = req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https';
    return 'emc_account='+token+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+maxAge+(secure?'; Secure':'');
  }

  function startSession(req,res,role,id) {
    const value = [Date.now()+ttl,role,id,random(16)].join('.');
    return json(res,200,{ok:true,role},{'Set-Cookie':cookie(req,value+'.'+sign(value).toString('hex'),ttl/1000)});
  }

  async function load() {
    try {
      const data = JSON.parse(await fs.promises.readFile(file,'utf8'));
      if (Array.isArray(data)) return {accounts:data,invites:[]};
      if (!data || !Array.isArray(data.accounts) || !Array.isArray(data.invites)) throw Error('Formato de contas inválido');
      return data;
    } catch (error) {
      if (error.code === 'ENOENT') return {accounts:[],invites:[]};
      throw error;
    }
  }

  async function activeEmcAccount(id) {
    const {accounts} = await load();
    return accounts.find(a=>a.id===id && a.active && a.affiliation==='emc');
  }

  async function profile(req) {
    const current = session(req);
    if (current?.role !== 'emc') {
      return current && {...current, canSell:current.role==='admin', canManageInventory:current.role==='admin'};
    }
    const account = await activeEmcAccount(current.id);
    if (!account) return null;
    const emcRole = emcRoleOf(account);
    return {...current, emcRole, canSell:emcRole==='venda', canManageInventory:emcRole==='producao'};
  }

  async function diversosAccess(req) {
    const current = session(req);
    const all = () => diversos.list.map(({id})=>id);
    if (current?.role === 'admin') return {admin:true, products:all()};
    if (current?.role !== 'emc') return {admin:false, products:[]};
    const account = await activeEmcAccount(current.id);
    if (account && emcRoleOf(account)==='producao') return {admin:false, products:all()};
    return {admin:false, products:(account?.diversos || []).filter(id=>diversos.products.has(id))};
  }

  function change(update) {
    const work = queue.then(async () => {
      const state = await load();
      const result = await update(state.accounts,state.invites);
      await fs.promises.mkdir(directory,{recursive:true,mode:0o700});
      const temporary = file+'.'+random(8)+'.tmp';
      try {
        await fs.promises.writeFile(temporary,JSON.stringify(state),{flag:'wx',mode:0o600});
        await fs.promises.rename(temporary,file);
      } finally {
        await fs.promises.rm(temporary,{force:true}).catch(()=>{});
      }
      return result;
    });
    queue = work.catch(()=>{});
    return work;
  }

  async function derive(input,salt) {
    if (activeHashes >= 2) throw httpError(429,'Aguarde um instante e tente novamente.');
    activeHashes++;
    try {
      return await scrypt(input,Buffer.from(salt,'hex'),32,{N:32768,r:8,p:3,maxmem:48*1024*1024});
    } finally {
      activeHashes--;
    }
  }

  function throttle(key, limit) {
    const now = Date.now();
    if (attempts.size >= 2000) {
      for (const [id,item] of attempts) if (item.until <= now) attempts.delete(id);
      if (attempts.size >= 2000 && !attempts.has(key)) throw httpError(429,'Aguarde um instante e tente novamente.');
    }
    const item = attempts.get(key);
    if (!item || item.until <= now) return attempts.set(key,{until:now+15*60_000,count:1});
    if (item.count >= limit) throw httpError(429,'Aguarde alguns minutos e tente novamente.');
    item.count++;
  }

  async function sealCpf(cpf) {
    const location = path.join(directory,'cpf-key');
    await fs.promises.mkdir(directory,{recursive:true,mode:0o700});
    try {
      await fs.promises.writeFile(location,crypto.randomBytes(32),{flag:'wx',mode:0o600});
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    const key = await fs.promises.readFile(location);
    if (key.length !== 32) throw Error('Chave de CPF inválida');
    const nonce = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm',key,nonce);
    const encrypted = Buffer.concat([cipher.update(cpf,'utf8'),cipher.final()]);
    return Buffer.concat([nonce,cipher.getAuthTag(),encrypted]).toString('base64');
  }

  async function register(req,res,body) {
    if (!emailPattern.test(configuredEmail)) throw httpError(503,'O cadastro ainda não foi habilitado.');
    const username = normalize(body.username), email = normalize(body.email);
    const cargo = typeof body.cargo === 'string' ? body.cargo.trim() : '';
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    const registration = typeof body.registration === 'string' ? body.registration.trim() : '';
    const cpf = typeof body.cpf === 'string' ? body.cpf.replace(/[.\s-]/g,'') : '';
    if (!/^\S+(?:\s+\S+)+$/.test(fullName) || fullName.length > 150) throw httpError(400,'Informe o nome completo.');
    if (!registration || registration.length > 40) throw httpError(400,'Informe o número de registro.');
    if (!validCpf(cpf)) throw httpError(400,'Confira o CPF informado.');
    const secret = body.password;
    if (!usernamePattern.test(username) || username === 'admin') throw httpError(400,'Escolha um usuário com 3 a 40 caracteres, usando letras, números, ponto, hífen ou sublinhado.');
    if (!emailPattern.test(email) || email.length > 254 || email === configuredEmail) throw httpError(400,'Informe um e-mail válido para a conta.');
    if (cargo.length < 2 || cargo.length > 80) throw httpError(400,'Informe o cargo com 2 a 80 caracteres.');
    if (typeof secret !== 'string' || [...secret].length < 15 || [...secret].length > 128) throw httpError(400,'Use uma senha com 15 a 128 caracteres.');
    const code = normalize(body.code).replace(/[\s-]/g,'');
    if (!/^[a-f0-9]{16}$/.test(code)) throw httpError(400,'Informe o código de cadastro enviado pelo administrador.');
    throttle('signup:'+req.socket.remoteAddress,25);
    const codeHash = digest(code).toString('hex');
    const validInvite = invite => invite.hash===codeHash && invite.until>Date.now();
    const invalidInvite = () => httpError(403,'Código inválido, expirado ou já utilizado.');
    if (!(await load()).invites.some(validInvite)) throw invalidInvite();
    const salt = random(16);
    const hash = (await derive(secret,salt)).toString('hex');
    const account = await change(async (accounts,invites) => {
      const index = invites.findIndex(validInvite);
      if (index===-1) throw invalidInvite();
      if (accounts.some(a=>a.username===username || a.email===email)) throw httpError(409,'Usuário ou e-mail já cadastrado.');
      const encryptedCpf = await sealCpf(cpf);
      const invitation = invites[index];
      const {affiliation} = invitation;
      const record = {id:random(16),username,email,cargo,fullName,registration,encryptedCpf,cpfEnding:cpf.slice(-2),salt,hash,affiliation,active:true};
      if (affiliation==='emc') record.emcRole = emcRoleOf(invitation);
      accounts.push(record);
      invites.splice(index,1);
      return record;
    });
    return startSession(req,res,account.affiliation,account.id);
  }

  async function login(req,res,body) {
    const identifier = normalize(body.identifier), secret = body.password;
    if (!(usernamePattern.test(identifier) || (emailPattern.test(identifier) && identifier.length<=254)) ||
        typeof secret !== 'string' || !secret || secret.length > 512) throw httpError(401,'Usuário, e-mail ou senha inválidos.');
    const admin = identifier==='admin' || identifier===configuredEmail;
    throttle('login:'+(admin?'admin':identifier),10);
    if (admin) {
      if (!same(adminPasswordHash,digest(secret))) throw httpError(401,'Usuário, e-mail ou senha inválidos.');
      attempts.delete('login:admin');
      return startSession(req,res,'admin','admin');
    }
    const account = (await load()).accounts.find(a=>a.username===identifier || a.email===identifier);
    const hash = await derive(secret,account?.salt || dummySalt);
    if (!account || !same(Buffer.from(account.hash,'hex'),hash)) throw httpError(401,'Usuário, e-mail ou senha inválidos.');
    let role = account.affiliation;
    if (!account.active) {
      const code = normalize(body.code).replace(/[\s-]/g,'');
      if (!/^[a-f0-9]{16}$/.test(code)) throw httpError(403,'Informe o código enviado pelo administrador.','ACTIVATION_REQUIRED');
      role = await change(accounts => {
        const pending = accounts.find(a=>a.id===account.id);
        if (!pending || pending.active || !pending.activation || pending.activation.until <= Date.now() ||
            !same(Buffer.from(pending.activation.hash,'hex'),digest(code))) {
          throw httpError(403,'Código inválido ou expirado. Confira o código com o administrador.','ACTIVATION_REQUIRED');
        }
        pending.active = true;
        delete pending.activation;
        return pending.affiliation;
      });
    }
    attempts.delete('login:'+identifier);
    return startSession(req,res,role,account.id);
  }

  async function handle(req,res,pathname) {
    const codeRoute = pathname.match(/^\/api\/admin\/accounts\/([a-f0-9]{32})\/code$/);
    const permissionRoute = pathname.match(/^\/api\/admin\/accounts\/([a-f0-9]{32})\/diversos$/);
    const roleRoute = pathname.match(/^\/api\/admin\/accounts\/([a-f0-9]{32})\/emc-role$/);
    const newInvite = pathname==='/api/admin/invites';
    const isAdminRoute = pathname==='/api/admin/accounts' || newInvite || Boolean(codeRoute || permissionRoute || roleRoute);
    if (!isAdminRoute && !['/api/session','/api/login','/api/register','/api/logout','/api/diversos'].includes(pathname)) return false;
    try {
      if (isAdminRoute && session(req)?.role!=='admin') throw httpError(403,'Acesso de administrador necessário.');
      if (pathname==='/api/diversos') {
        if (req.method!=='GET') throw httpError(405,'Método não aceito.');
        if (!session(req)) throw httpError(401,'Entre no catálogo.');
        json(res,200,await diversosAccess(req));
      } else if (pathname==='/api/session' && req.method==='GET') {
        const current = await profile(req);
        if (!current) json(res,401,{ok:false});
        else {
          const {role,emcRole,canSell,canManageInventory} = current;
          json(res,200,{ok:true,role,emcRole,canSell,canManageInventory});
        }
      } else if (pathname==='/api/admin/accounts' && req.method==='GET') {
        const {accounts} = await load();
        json(res,200,{diversosProducts:diversos.list, accounts:accounts.map(
          ({id,username,email,cargo,fullName,registration,cpfEnding,affiliation,active,activation,emcRole,diversos = []})=>
            ({id,username,email,cargo,fullName,registration,cpfEnding,affiliation,active,diversos,emcRole:affiliation==='emc'?emcRole ?? 'venda':undefined,hasCode:Boolean(activation && activation.until>Date.now())}))
        });
      } else if (req.method==='POST' && pathname!=='/api/session' && pathname!=='/api/admin/accounts') {
        const origin = req.headers.origin;
        if (origin && new URL(origin).host!==req.headers.host) throw httpError(403,'Origem inválida.');
        if (!(req.headers['content-type']||'').toLowerCase().startsWith('application/json')) throw httpError(415,'Formato não aceito.');
        const body = await readBody(req);
        if (pathname==='/api/register') await register(req,res,body);
        else if (pathname==='/api/login') await login(req,res,body);
        else if (pathname==='/api/logout') json(res,200,{ok:true},{'Set-Cookie':cookie(req,'',0)});
        else if (roleRoute) {
          if (!emcRoles.has(body.emcRole)) throw httpError(400,'Selecione Venda ou Produção.');
          await change(accounts=>{
            const target = accounts.find(a=>a.id===roleRoute[1] && a.active && a.affiliation==='emc');
            if (!target) throw httpError(404,'Conta EMC ativa não encontrada.');
            target.emcRole = body.emcRole;
          });
          json(res,200,{ok:true});
        } else if (permissionRoute) {
          const selected = body.products;
          if (!Array.isArray(selected) || selected.length>diversos.products.size ||
              new Set(selected).size!==selected.length || selected.some(id=>!diversos.products.has(id))) {
            throw httpError(400,'Confira a seleção de brinquedos.');
          }
          await change(accounts=>{
            const target = accounts.find(a=>a.id===permissionRoute[1] && a.active && a.affiliation==='emc');
            if (!target) throw httpError(404,'Conta EMC ativa não encontrada.');
            target.diversos = selected;
          });
          json(res,200,{ok:true});
        }
        else if (newInvite || codeRoute) {
          if (!['emc','space'].includes(body.affiliation)) throw httpError(400,'Escolha EMC ou Space.');
          const emcRole = body.affiliation==='emc' ? body.emcRole ?? 'venda' : undefined;
          if (emcRole !== undefined && !emcRoles.has(emcRole)) throw httpError(400,'Selecione Venda ou Produção.');
          const code = random(8);
          const activation = {hash:digest(code).toString('hex'),until:Date.now()+codeLifetime};
          await change((accounts,invites)=>{
            if (newInvite) {
              const live = invites.filter(invite=>invite.until>Date.now());
              invites.splice(0,invites.length,...live,{...activation,affiliation:body.affiliation,emcRole});
              return;
            }
            const target = accounts.find(a=>a.id===codeRoute[1]);
            if (!target || target.active) throw httpError(409,'A conta não está pendente.');
            target.affiliation = body.affiliation;
            target.emcRole = emcRole;
            target.activation = activation;
          });
          json(res,200,{code:code.toUpperCase().match(/.{4}/g).join('-')});
        }
      } else throw httpError(405,'Método não aceito.');
    } catch (error) {
      if (!error.status) console.error('Falha no serviço de contas:',error.message);
      if (!res.destroyed) json(res,error.status || 503,{ok:false,message:error.status?error.message:'O serviço de contas está indisponível.',code:error.code});
    }
    return true;
  }
  async function salesName(current) {
    if (current.role==='admin') return 'Admin';
    const seller = await activeEmcAccount(current.id);
    return seller && emcRoleOf(seller)==='venda' ? seller.fullName || seller.username : null;
  }

  return {session,profile,handle,diversosAccess,salesName};
}

module.exports = {createCatalogAccounts,validCpf};
