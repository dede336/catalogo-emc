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
