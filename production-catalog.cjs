'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const extData = /(<script type="application\/json" id="extData">)([^<]+)(<\/script>)/;
const loteData = /(<script type="application\/json" id="loteData">)([^<]+)(<\/script>)/;
const covers = /(<(?:div|section)\b[^>]*\bid="(?:apresentacao|m(?:[2-9]|1\d|2[0-5]|cama2m)cover|babyPresentation)"[^>]*>[\s\S]*?<div class="emc-presentation-controls">[\s\S]*?<\/div>)([\s\S]*?)(?=<\/(?:div|section)>)/g;
const imageMarkup = /<svg\b[\s\S]*?<\/svg>|<img\b[^>]*>/gi;
const imageFile = /(?:data-emc-src|data-diversos-src|href|src)="(\/?assets\/[^"]+)"/g;

function prepareProductionCatalog(html) {
  const assets = new Set();
  const remember = value => {
    if (typeof value === 'string' && /^\/?assets\//.test(value)) assets.add('/' + value.replace(/^\//,''));
  };
  if (!extData.test(html) || !loteData.test(html)) throw Error('Apresentações do catálogo indisponíveis.');
  let sanitized = html
    .replace(extData, (_, open, json, close) => {
      for (const file of Object.values(JSON.parse(json))) remember(file);
      return open + '{}' + close;
    })
    .replace(loteData, (_, open, json, close) => {
      const models = JSON.parse(json);
      for (const model of Object.values(models)) {
        remember(model.presentation);
        delete model.presentation;
      }
      return open + JSON.stringify(models).replaceAll('<','\\u003c') + close;
    })
    .replace(covers, (_, controls, content) => controls + content.replace(imageMarkup, markup => {
      for (const [,file] of markup.matchAll(imageFile)) remember(file);
      return '';
    }));

  // Some prices also appear in image descriptions.
  sanitized = sanitized.replace(/R\$\s*\d[\d.]*,\d{2}/g,'')
    .replace(/\sdata-presentation-price-offset="[^"]*"/g,'')
    .replace(/<a\b[^>]*href="\/vendas"[^>]*>[\s\S]*?<\/a>/g,'')
    .replace('  photo.src = data[id];','  if (data[id]) photo.src = data[id];')
    .replace('img.src=item.presentation;', 'if(item.presentation)img.src=item.presentation;')
    .replace('picture.src ||= picture.dataset.diversosSrc;','if (picture?.dataset.diversosSrc) picture.src ||= picture.dataset.diversosSrc;')
    .replace('  function attach(presentation,modelId) {','  function attach(presentation,modelId) {\n    if (document.documentElement.hasAttribute("data-production-catalog")) return;')
    .replace('<html ', '<html data-production-catalog ')
    .replace('</head>','<style>.emc-card-price,.ext-presentation,#lotePresentation{display:none!important}</style></head>');
  return {body:Buffer.from(sanitized), assets};
}

function createProductionCatalog(root) {
  let prepared;
  const load = () => prepared ??= fs.readFile(path.join(root,'index.html'),'utf8')
    .then(prepareProductionCatalog).catch(error => {prepared=undefined;throw error;});
  return {
    async page() { return (await load()).body; },
    async isPresentation(pathname) {
      return (await load()).assets.has(pathname.replace(/\.(?:br|gz|gzip)$/i,''));
    },
  };
}
module.exports = {createProductionCatalog,prepareProductionCatalog};
