'use strict';

const products = new Map([
  ['playground-baby', {
    label: 'Playground Baby',
    assetsPrefix: '/assets/diversos/playground-baby-',
    shareModels: ['playgroundbaby', 'playgroundbaby2'],
  }],
  ['projeto-lagares', {
    label: 'Projeto Lagares',
    assetsPrefix: '/assets/diversos/lagares-',
    shareModels: ['lagares'],
  }],
  ['projeto-lagares-2', {
    label: 'Projeto Lagares • Modelo 2',
    assetsPrefix: '/assets/diversos/modelo2-lagares-',
    shareModels: ['lagares2'],
  }],
  ['projeto-lagares-3', {
    label: 'Projeto Lagares • Modelo 3',
    assetsPrefix: '/assets/diversos/modelo3-lagares-',
    shareModels: ['lagares3'],
  }],
  ['modelo-2037', {
    label: 'Modelo 2037',
    assetsPrefix: '/assets/diversos/modelo-2037-',
    shareModels: ['modelo2037'],
  }],
  ['2050-novo', {
    label: '2050 Novo',
    assetsPrefix: '/assets/diversos/2050-novo-',
    shareModels: ['modelo2050novo'],
  }],
  ['trairas', {
    label: 'TRAIRAS',
    assetsPrefix: '/assets/diversos/trairas-',
    shareModels: ['trairas'],
  }],
]);

const list = Array.from(products, ([id, {label}]) => ({id, label}));

function productForAsset(pathname) {
  for (const [id, product] of products) {
    if (pathname.startsWith(product.assetsPrefix)) return id;
  }
}

function productForModel(model) {
  for (const [id, product] of products) {
    if (product.shareModels.includes(model)) return id;
  }
}

module.exports = {products, list, productForAsset, productForModel};
