'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {fileType} = require('./sale-documents.cjs');

const identifier = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const photoPath = new RegExp('^/api/estoque/('+identifier+')/fotos/('+identifier+')$');
const photoName = new RegExp('^'+identifier+'$');
const maxBytes = 768 * 1024;
const maxPhotos = 6;

function fail(status, message) {
  throw Object.assign(new Error(message), {status});
}

function imageMime(bytes) {
  const [mime] = fileType(bytes);
  if (!mime?.startsWith('image/')) fail(415, 'Envie uma foto JPEG, PNG ou WebP.');
  return mime;
}

async function readPhoto(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) fail(413, 'Foto acima do limite de envio.');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (req.headers['content-type'] !== imageMime(bytes)) fail(415, 'Formato de foto inválido.');
  return bytes;
}

function createInventoryPhotos(directory) {
  const folder = itemId => path.join(directory, 'inventory-photos', itemId);
  let queue = Promise.resolve();

  function change(update) {
    const work = queue.then(update);
    queue = work.catch(() => {});
    return work;
  }

  async function list(itemId) {
    try {
      const files = await fs.readdir(folder(itemId), {withFileTypes: true});
      return files.filter(file => file.isFile() && photoName.test(file.name)).map(file => file.name).sort();
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }

  async function add(req, itemId, photoId) {
    const bytes = await readPhoto(req);
    return change(async () => {
      const photos = await list(itemId);
      if (photos.includes(photoId)) return photos;
      if (photos.length >= maxPhotos) fail(409, 'Cada item pode ter até 6 fotos.');
      const target = folder(itemId);
      await fs.mkdir(target, {recursive: true, mode: 0o700});
      const temporary = path.join(target, '.' + randomUUID() + '.tmp');
      try {
        await fs.writeFile(temporary, bytes, {flag: 'wx', mode: 0o600});
        await fs.rename(temporary, path.join(target, photoId));
      } finally {
        await fs.rm(temporary, {force: true}).catch(() => {});
      }
      return [...photos, photoId].sort();
    });
  }

  async function read(itemId, photoId) {
    try {
      const bytes = await fs.readFile(path.join(folder(itemId), photoId));
      return {bytes, mime: imageMime(bytes)};
    } catch (error) {
      if (error.code === 'ENOENT') fail(404, 'Foto não encontrada.');
      throw error;
    }
  }

  function remove(itemId, photoId) {
    return change(async () => {
      await fs.rm(path.join(folder(itemId), photoId), {force: true});
      return list(itemId);
    });
  }

  return {list, add, read, remove};
}

module.exports = {createInventoryPhotos, photoPath};
