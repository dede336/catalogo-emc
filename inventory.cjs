'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {catalogProducts} = require('./sales.cjs');
const {createInventoryPhotos, photoPath} = require('./inventory-photos.cjs');

const categories = new Set(['acabado', 'semiacabado', 'materia-prima']);
const componentCategories = new Map([
  ['acabado', new Set(['semiacabado', 'materia-prima'])],
  ['semiacabado', new Set(['materia-prima'])]
]);
const units = new Set(['un', 'kg', 'g', 'm', 'mm', 'm²', 'm³', 'L']);
const noStore = {'Cache-Control': 'no-store'};
const catalogOrder = ['play', 'tramp', 'cama', 'diversos', 'ext'];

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

function checkOrigin(req) {
  if (!req.headers.origin) return;
  let origin;
  try { origin = new URL(req.headers.origin); } catch { fail(403, 'Origem inválida.'); }
  if (origin.host !== req.headers.host) fail(403, 'Origem inválida.');
}

async function readData(req) {
  if ((req.headers['content-type'] || '').split(';')[0].trim().toLowerCase() !== 'application/json') {
    fail(415, 'Envie os dados no formato JSON.');
  }
  checkOrigin(req);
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

function parseUnitPrice(input = '') {
  if (typeof input !== 'string') fail(400, 'Informe o preço unitário.');
  const value = field(input, 20);
  if (!value) return null;
  const localFormat = /^(?:\d{1,9}|\d{1,3}(?:\.\d{3}){1,2})(?:,\d{1,2})?$/;
  const decimalFormat = /^\d{1,9}\.\d{1,2}$/;
  if (!localFormat.test(value) && !decimalFormat.test(value)) {
    fail(400, 'Informe um preço em reais, por exemplo 25,50.');
  }
  const decimal = localFormat.test(value) ? value.replaceAll('.', '').replace(',', '.') : value;
  const [whole, fraction = ''] = decimal.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

function nextInventoryCode(category, items) {
  const prefix = category === 'materia-prima' ? 'MAP' : 'SMA';
  const pattern = new RegExp('^' + prefix + '(\\d+)$');
  let last = 0n;
  for (const item of items) {
    const match = item.code?.match(pattern);
    if (match && BigInt(match[1]) > last) last = BigInt(match[1]);
  }
  return prefix + String(last + 1n).padStart(2, '0');
}

function newItem(data, items) {
  const name = field(data.name, 120, true);
  const {category, unit, area = 'internal'} = data;
  if (!categories.has(category) || !units.has(unit)) fail(400, 'Selecione uma categoria e uma unidade.');
  const code = category === 'acabado' ? field(data.code, 40).toUpperCase() : nextInventoryCode(category, items);
  if (!code) fail(400, 'Informe o código do produto.');
  if (items.some(item => item.code === code)) fail(409, 'Já existe um item com esse código.');
  const item = {id: randomUUID(), name, code, category, unit, balance: 0, movements: [],
    unitPriceCents: parseUnitPrice(data.unitPrice)};
  if (category === 'acabado') {
    if (area !== 'internal' && area !== 'external') fail(400, 'Selecione a área do produto acabado.');
    item.area = area;
  }
  const initialQuantity = data.initialQuantity ?? '';
  if (typeof initialQuantity !== 'string' || initialQuantity.trim()) {
    const quantity = parseQuantity(initialQuantity, unit, {allowZero: true});
    if (quantity) {
      checkStockMovement(item);
      recordMovement(item, 'entrada', quantity, 'Saldo inicial');
    }
  }
  return item;
}

function parseQuantity(input, unit, {allowZero = false} = {}) {
  const value = typeof input === 'string' ? input.trim() : '';
  if (!/^\d{1,9}(?:[,.]\d{1,3})?$/.test(value)) fail(400, 'Informe uma quantidade com até três casas decimais.');
  const [whole, fraction = ''] = value.split(/[,.]/);
  const quantity = Number(whole) * 1000 + Number(fraction.padEnd(3, '0'));
  if ((!allowZero && !quantity) || (unit === 'un' && quantity % 1000)) {
    fail(400, unit === 'un' ? 'Informe uma quantidade inteira maior que zero.' : 'Informe uma quantidade maior que zero.');
  }
  return quantity;
}

function compositionFor(data, item, items) {
  if (isExternal(item)) fail(400, 'Modelos da Área Externa já vêm prontos para montagem.');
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

function movementQuantity(data, item) {
  if (data.conversion === undefined) return {quantity: parseQuantity(data.quantity, item.unit)};
  if (data.type !== 'entrada') fail(400, 'Conversões são permitidas apenas nas entradas.');
  const conversion = data.conversion;
  if (conversion?.kind === 'packaging') {
    const name = field(conversion.name, 40, true);
    if (typeof conversion.count !== 'string' || !/^\d{1,9}$/.test(conversion.count.trim())) {
      fail(400, 'Informe um número inteiro de embalagens.');
    }
    const count = Number(conversion.count);
    if (!count) fail(400, 'Informe pelo menos uma embalagem.');
    const quantityPerPackage = parseQuantity(conversion.quantityPerPackage, item.unit);
    return {quantity: count * quantityPerPackage, conversion: {kind: 'packaging', name, count, quantityPerPackage}};
  }
  if (conversion?.kind === 'weight' && item.unit === 'mm') {
    const kilograms = parseQuantity(conversion.kilograms, 'kg');
    const millimetersPerKg = parseQuantity(conversion.millimetersPerKg, 'mm');
    // As entradas são guardadas em milésimos. Arredonda o resultado para 0,001 mm.
    const quantity = Number((BigInt(kilograms) * BigInt(millimetersPerKg) + 500n) / 1000n);
    if (!quantity) fail(400, 'A conversão resultou em menos de 0,001 mm.');
    return {quantity, conversion: {kind: 'weight', kilograms, millimetersPerKg}};
  }
  fail(400, 'Conversão inválida para a unidade de estoque.');
}

function recordMovement(item, type, quantity, note, conversion) {
  const balance = item.balance + (type === 'entrada' ? quantity : -quantity);
  if (balance < 0) fail(409, 'Quantidade maior que o saldo disponível.');
  if (!Number.isSafeInteger(balance)) fail(409, 'O novo saldo ultrapassa o limite permitido.');
  item.balance = balance;
  const movement = {type, quantity, balance, note, date: new Date().toISOString()};
  if (conversion) movement.conversion = conversion;
  item.movements.push(movement);
}

function isExternal(item) {
  return item.catalogGroup === 'ext' || item.area === 'external';
}

function itemAvailability(item) {
  const external = isExternal(item);
  const madeToOrder = !external && Boolean(item.catalogGroup || item.area === 'internal');
  return {external, madeToOrder, tracksStock: item.category === 'materia-prima'};
}

function checkStockMovement(item) {
  if (!itemAvailability(item).tracksStock) {
    fail(400, 'Somente matérias-primas têm controle de estoque.');
  }
}

function registerFinishedProducts(items) {
  const counters = {AE: 0, AI: 0};
  for (const item of items) {
    const match = item.registrationCode?.match(/^(AE|AI)(\d+)$/);
    if (match) counters[match[1]] = Math.max(counters[match[1]], Number(match[2]));
  }
  let changed = false;
  for (const item of items) {
    if (item.category !== 'acabado' || item.registrationCode) continue;
    const prefix = isExternal(item) ? 'AE' : 'AI';
    item.registrationCode = prefix + String(++counters[prefix]).padStart(2, '0');
    changed = true;
  }
  return changed;
}

function visibleItem(item, admin) {
  if (admin) return item;
  const {unitPriceCents, catalogPriceCents, ...result} = item;
  return result;
}

function allowsPhotos(item) {
  return item.category === 'materia-prima' || item.category === 'semiacabado';
}

function itemSummary(item) {
  const {id, name, code, registrationCode, category, unit, balance, catalogGroup, unitPriceCents, catalogPriceCents} = item;
  return {id, name, code, registrationCode, category, unit, balance, catalogGroup, unitPriceCents, catalogPriceCents,
    catalogImages: item.catalogImages, ...itemAvailability(item)};
}

function createInventoryHandler({root, accounts, directory = path.join(os.homedir(), '.config', 'catalogo-emc')}) {
  const file = path.join(directory, 'inventory.json');
  const photos = createInventoryPhotos(directory);
  let queue = Promise.resolve();
  let catalog;
  let registration;

  function catalogItems() {
    catalog ??= fs.readFile(path.join(root, 'index.html'), 'utf8').then(html => {
      const products = catalogProducts(html, {admin: true}, {includeUnpriced: true, includeImages: true});
      const ordered = [...products.values()].sort((a, b) => {
        const group = id => catalogOrder.indexOf(id.split('-')[0]);
        return group(a.id) - group(b.id) || a.id.localeCompare(b.id, 'pt-BR', {numeric: true});
      });
      return new Map(ordered.map(({id, name, priceCents, images}) => {
        const catalogGroup = id === 'cama-2m' ? 'play' : id.split('-')[0];
        return [id, {id, name, code: id.toUpperCase(), category: 'acabado', unit: 'un',
          catalogGroup, catalogPriceCents: priceCents, catalogImages: images}];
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
      const result = update?.(items);
      const registered = registerFinishedProducts(items);
      if (!update && !registered) return;
      await fs.mkdir(directory, {recursive: true, mode: 0o700});
      const temporary = file + '.' + randomUUID() + '.tmp';
      try {
        const stored = items.map(({catalogPriceCents, catalogImages, ...item}) => item);
        await fs.writeFile(temporary, JSON.stringify(stored), {flag: 'wx', mode: 0o600});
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
    const photo = pathname.match(photoPath);
    if (!page && !list && !detail && !photo) return false;

    try {
      const session = await accounts.profile(req);
      if (!session?.canManageInventory) {
        if (page && ['GET', 'HEAD'].includes(req.method)) {
          res.writeHead(303, {...noStore, Location: '/conta'}).end();
        } else {
          send(res, session ? 403 : 401, {error: 'Acesso de Produção ou Admin necessário.'});
        }
        return true;
      }
      const admin = session.role === 'admin';
      const allowed = page ? ['GET', 'HEAD'] : list ? ['GET', 'POST'] :
        photo ? ['GET', 'HEAD', 'PUT', 'DELETE'] : ['GET', 'POST', 'PUT', 'PATCH'];
      if (!allowed.includes(req.method)) {
        send(res, 405, {error: 'Método inválido.'}, {Allow: allowed.join(', ')});
        return true;
      }
      if (page) {
        const content = await fs.readFile(path.join(root, 'estoque.html'));
        res.writeHead(200, {...noStore, 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': content.length});
        res.end(req.method === 'HEAD' ? undefined : content);
        return true;
      }

      if (photo) {
        const [, itemId, photoId] = photo;
        const item = (await load()).find(entry => entry.id === itemId);
        if (!item || !allowsPhotos(item)) fail(404, 'Item não encontrado para fotos.');
        if (req.method === 'GET' || req.method === 'HEAD') {
          const {bytes, mime} = await photos.read(itemId, photoId);
          res.writeHead(200, {...noStore, 'Content-Type': mime, 'Content-Length': bytes.length});
          res.end(req.method === 'HEAD' ? undefined : bytes);
        } else {
          checkOrigin(req);
          const photoIds = req.method === 'PUT' ? await photos.add(req, itemId, photoId) : await photos.remove(itemId, photoId);
          send(res, 200, {photos: photoIds});
        }
        return true;
      }

      if (req.method === 'GET') {
        registration ??= change().catch(error => {
          registration = undefined;
          throw error;
        });
        await registration;
      }

      if (list && req.method === 'GET') {
        send(res, 200, {items: (await load()).map(item => visibleItem(itemSummary(item), admin)), canEditPrices: admin});
      } else if (list) {
        const data = await readData(req);
        const item = await change(items => {
          const entry = newItem(admin ? data : {...data, unitPrice: undefined}, items);
          if (data.components !== undefined) entry.components = compositionFor(data, entry, items);
          items.push(entry);
          return entry;
        });
        send(res, 201, {item: visibleItem(itemSummary(item), admin)});
      } else if (req.method === 'GET') {
        const item = (await load()).find(entry => entry.id === detail[1]);
        if (!item) fail(404, 'Item não encontrado.');
        const photoIds = allowsPhotos(item) ? await photos.list(item.id) : undefined;
        send(res, 200, {item: visibleItem({...item, ...itemAvailability(item), photos: photoIds}, admin)});
      } else {
        const data = await readData(req);
        const item = await change(items => {
          const entry = items.find(item => item.id === detail[1]);
          if (!entry) fail(404, 'Item não encontrado.');
          if (req.method === 'PUT') {
            entry.components = compositionFor(data, entry, items);
          } else if (req.method === 'PATCH') {
            if (!admin) fail(403, 'Somente o Admin pode alterar preços.');
            if (typeof data.unitPrice !== 'string') fail(400, 'Informe o preço unitário.');
            entry.unitPriceCents = parseUnitPrice(data.unitPrice);
          } else {
            checkStockMovement(entry);
            const {type} = data;
            if (!['entrada', 'saida'].includes(type)) fail(400, 'Selecione entrada ou saída.');
            const {quantity, conversion} = movementQuantity(data, entry);
            recordMovement(entry, type, quantity, field(data.note, 300), conversion);
            if (conversion?.kind === 'weight') entry.millimetersPerKg = conversion.millimetersPerKg;
          }
          return entry;
        });
        send(res, req.method === 'POST' ? 201 : 200, {item: visibleItem({...item, ...itemAvailability(item)}, admin)});
      }
    } catch (error) {
      if (!error.status) console.error('Falha no estoque EMC:', error.message);
      send(res, error.status || 500, {error: error.status ? error.message : 'Não foi possível acessar o estoque.'});
    }
    return true;
  };
}

module.exports = {createInventoryHandler};
