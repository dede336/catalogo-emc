'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {catalogProducts} = require('./sales.cjs');

const categories = new Set(['acabado', 'semiacabado', 'materia-prima']);
const componentCategories = new Map([
  ['acabado', new Set(['semiacabado', 'materia-prima'])],
  ['semiacabado', new Set(['materia-prima'])]
]);
const units = new Set(['un', 'kg', 'g', 'm', 'm²', 'm³', 'L']);
const noStore = {'Cache-Control': 'no-store'};

function send(res, status, data, headers = {}) {
  res.writeHead(status, {...noStore, 'Content-Type': 'application/json; charset=utf-8', ...headers});
  res.end(JSON.stringify(data));
}

function fail(status, message) {
  throw Object.assign(new Error(message), {status});
}

function field(value, max, required = false) {
  const text = typeof value === 'string' ? value.trim() : '';
  if ((required && !text) || text.length > max) fail(400, 'Confira os campos do formulário.');
  return text;
}

async function readData(req) {
  if ((req.headers['content-type'] || '').split(';')[0].trim().toLowerCase() !== 'application/json') {
    fail(415, 'Envie os dados no formato JSON.');
  }
  if (req.headers.origin) {
    let origin;
    try { origin = new URL(req.headers.origin); } catch { fail(403, 'Origem inválida.'); }
    if (origin.host !== req.headers.host) fail(403, 'Origem inválida.');
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8192) fail(413, 'Os dados excedem o limite.');
    chunks.push(chunk);
  }
  let data;
  try {
    data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    fail(400, 'Dados inválidos.');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail(400, 'Dados inválidos.');
  return data;
}

function newItem(data, items) {
  const name = field(data.name, 120, true);
  const code = field(data.code, 40).toUpperCase();
  const {category, unit} = data;
  if (!categories.has(category) || !units.has(unit)) fail(400, 'Selecione uma categoria e uma unidade.');
  if (code && items.some(item => item.code === code)) fail(409, 'Já existe um item com esse código.');
  return {id: randomUUID(), name, code, category, unit, balance: 0, movements: []};
}

function parseQuantity(input, unit) {
  const value = typeof input === 'string' ? input.trim() : '';
  if (!/^\d{1,9}(?:[,.]\d{1,3})?$/.test(value)) fail(400, 'Informe uma quantidade com até três casas decimais.');
  const [whole, fraction = ''] = value.split(/[,.]/);
  const quantity = Number(whole) * 1000 + Number(fraction.padEnd(3, '0'));
  if (!quantity || (unit === 'un' && quantity % 1000)) {
    fail(400, unit === 'un' ? 'Informe uma quantidade inteira maior que zero.' : 'Informe uma quantidade maior que zero.');
  }
  return quantity;
}

function compositionFor(data, item, items) {
  if (item.catalogGroup === 'ext') fail(400, 'Modelos da Área Externa já vêm prontos para montagem.');
  const allowed = componentCategories.get(item.category);
  if (!allowed) fail(400, 'A composição está disponível para produtos acabados e semiacabados.');
  if (!Array.isArray(data.components) || data.components.length > 100) {
    fail(400, 'Informe até 100 componentes.');
  }

  const available = new Map(items.filter(entry => allowed.has(entry.category)).map(entry => [entry.id, entry]));
  const used = new Set();
  return data.components.map(component => {
    const itemId = component?.itemId;
    const entry = available.get(itemId);
    if (!entry) fail(400, 'Selecione um componente válido para a categoria do produto.');
    if (used.has(itemId)) fail(400, 'Informe cada componente apenas uma vez.');
    used.add(itemId);
    return {itemId, quantity: parseQuantity(component.quantity, entry.unit)};
  });
}

function movementFor(data, item) {
  if (!['entrada', 'saida'].includes(data.type)) fail(400, 'Selecione entrada ou saída.');
  const quantity = parseQuantity(data.quantity, item.unit);
  const balance = item.balance + (data.type === 'entrada' ? quantity : -quantity);
  if (balance < 0) fail(409, 'Quantidade maior que o saldo disponível.');
  if (!Number.isSafeInteger(balance)) fail(409, 'O novo saldo ultrapassa o limite permitido.');
  return {type: data.type, quantity, balance, note: field(data.note, 300), date: new Date().toISOString()};
}

function itemSummary(item) {
  const {id, name, code, category, unit, balance, catalogGroup} = item;
  return {id, name, code, category, unit, balance, catalogGroup};
}

function createInventoryHandler({root, accounts, directory = path.join(os.homedir(), '.config', 'catalogo-emc')}) {
  const file = path.join(directory, 'inventory.json');
  let queue = Promise.resolve();
  let catalog;

  function catalogItems() {
    catalog ??= fs.readFile(path.join(root, 'index.html'), 'utf8').then(html => {
      const products = catalogProducts(html, {admin: true}, {includeUnpriced: true});
      return new Map([...products.values()].map(({id, name}) => {
        const catalogGroup = id === 'cama-2m' ? 'play' : id.split('-')[0];
        return [id, {id, name, code: id.toUpperCase(), category: 'acabado', unit: 'un', catalogGroup}];
      }));
    }).catch(error => {
      catalog = undefined;
      throw error;
    });
    return catalog;
  }

  async function load() {
    const [models, stored] = await Promise.all([
      catalogItems(),
      fs.readFile(file, 'utf8').then(JSON.parse).catch(error => {
        if (error.code === 'ENOENT') return [];
        throw error;
      })
    ]);
    const items = new Map([...models].map(([id, model]) => [id, {...model, balance: 0, movements: []}]));
    for (const item of stored) items.set(item.id, {...item, ...models.get(item.id)});
    return [...items.values()];
  }

  function change(update) {
    const work = queue.then(async () => {
      const items = await load();
      const result = update(items);
      await fs.mkdir(directory, {recursive: true, mode: 0o700});
      const temporary = file + '.' + randomUUID() + '.tmp';
      try {
        await fs.writeFile(temporary, JSON.stringify(items), {flag: 'wx', mode: 0o600});
        await fs.rename(temporary, file);
      } finally {
        await fs.rm(temporary, {force: true}).catch(() => {});
      }
      return result;
    });
    queue = work.catch(() => {});
    return work;
  }

  return async function handle(req, res, pathname) {
    const page = pathname === '/estoque' || pathname === '/estoque/' || pathname === '/estoque.html';
    const list = pathname === '/api/estoque';
    const detail = pathname.match(/^\/api\/estoque\/([a-f0-9-]{36}|(?:play|tramp|ext)-\d+|cama-2m|diversos-playground-baby)$/);
    if (!page && !list && !detail) return false;

    const session = accounts.session(req);
    if (session?.role !== 'admin') {
      if (page && ['GET', 'HEAD'].includes(req.method)) {
        res.writeHead(303, {...noStore, Location: '/conta'}).end();
      } else {
        send(res, session ? 403 : 401, {error: 'Entre com a conta de administrador.'});
      }
      return true;
    }

    try {
      const allowed = page ? ['GET', 'HEAD'] : list ? ['GET', 'POST'] : ['GET', 'POST', 'PUT'];
      if (!allowed.includes(req.method)) {
        send(res, 405, {error: 'Método inválido.'}, {Allow: allowed.join(', ')});
      } else if (page) {
        const content = await fs.readFile(path.join(root, 'estoque.html'));
        res.writeHead(200, {...noStore, 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': content.length});
        res.end(req.method === 'HEAD' ? undefined : content);
      } else if (list && req.method === 'GET') {
        send(res, 200, {items: (await load()).map(itemSummary)});
      } else if (list) {
        const data = await readData(req);
        const item = await change(items => {
          const entry = newItem(data, items);
          items.push(entry);
          return itemSummary(entry);
        });
        send(res, 201, {item});
      } else if (req.method === 'GET') {
        const item = (await load()).find(entry => entry.id === detail[1]);
        if (!item) fail(404, 'Item não encontrado.');
        send(res, 200, {item});
      } else if (req.method === 'PUT') {
        const data = await readData(req);
        const item = await change(items => {
          const entry = items.find(item => item.id === detail[1]);
          if (!entry) fail(404, 'Item não encontrado.');
          entry.components = compositionFor(data, entry, items);
          return entry;
        });
        send(res, 200, {item});
      } else {
        const data = await readData(req);
        const item = await change(items => {
          const entry = items.find(item => item.id === detail[1]);
          if (!entry) fail(404, 'Item não encontrado.');
          const movement = movementFor(data, entry);
          entry.balance = movement.balance;
          entry.movements.push(movement);
          return entry;
        });
        send(res, 201, {item});
      }
    } catch (error) {
      if (!error.status) console.error('Falha no estoque EMC:', error.message);
      send(res, error.status || 500, {error: error.status ? error.message : 'Não foi possível acessar o estoque.'});
    }
    return true;
  };
}

module.exports = {createInventoryHandler};
