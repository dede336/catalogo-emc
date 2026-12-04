(function(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.emcModelColors = factory();
})(typeof window === 'undefined' ? globalThis : window, function() {
  const colors = Object.freeze({
    verde: ['Verde', '#168449'],
    lima: ['Verde limão siciliano / neon', '#bbf122'],
    laranja: ['Laranja neon', '#ff6900'],
    vermelho: ['Vermelho', '#dc252d'],
    azulEscuro: ['Azul escuro', '#163a83'],
    azulClaro: ['Azul claro', '#55bff2'],
    rosa: ['Rosa neon', '#ff38aa'],
    preto: ['Preto', '#202024'],
    cinza: ['Cinza', '#7d8289'],
    branco: ['Branco', '#ffffff'],
  });
  const limit = 120;
  function normalize(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const entries = Object.entries(value);
    if (!entries.length || entries.length > limit || entries.some(([part, color]) =>
      !/^\d{1,5}:\d{1,3}$/.test(part) || !Object.hasOwn(colors, color))) return null;
    return Object.fromEntries(entries);
  }
  function productForModel(model) {
    if (typeof model !== 'string') return null;
    if (/^(?:[1-9]|1\d|2[0-5])$/.test(model)) return 'play-' + model;
    if (/^tramp[1-7]$/.test(model)) return model.replace('tramp', 'tramp-');
    if (model === 'cama2m') return 'cama-2m';
    if (model === 'playgroundbaby' || model === 'playgroundbaby2') return 'diversos-playground-baby';
    return null;
  }
  function editable(mesh, mat, model) {
    if (!mat?.color || mat.transparent || mat.color.getHSL({}).s < .18) return false;
    if (mat.metalness >= .65 && mat.roughness < .55) return false;
    const fixed = /metalon|conex|connect|fitting|junction|coupler|chassis|estrutura[_ -]?met[aá]lica/i;
    if (fixed.test(mat.name)) return false;
    for (let node = mesh; node && node !== model; node = node.parent) {
      if (fixed.test(node.name)) return false;
    }
    return true;
  }
  function parts(model) {
    const entries = new Map();
    const byMesh = new Map();
    let index = 0;
    model.traverse(mesh => {
      if (!mesh.isMesh) return;
      const meshIndex = index++;
      byMesh.set(mesh, meshIndex);
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      materials.forEach((mat, slot) => {
        if (editable(mesh, mat, model)) entries.set(meshIndex + ':' + slot, {mesh, mat, slot});
      });
    });
    return {entries, byMesh};
  }
  function preview(model) {
    const {entries, byMesh} = parts(model);
    const original = new Map();
    const applied = new Map();
    function restore() {
      for (const [mesh, material] of original) mesh.material = material;
      for (const material of applied.values()) material.dispose();
      original.clear();
      applied.clear();
    }
    function apply(palette) {
      restore();
      for (const [key, color] of Object.entries(palette ?? {})) {
        const part = entries.get(key);
        if (!part || !Object.hasOwn(colors, color)) continue;
        const {mesh, mat, slot} = part;
        if (!original.has(mesh)) original.set(mesh, mesh.material);
        const clone = mat.clone();
        clone.color.set(colors[color][1]);
        if (Array.isArray(mesh.material)) {
          mesh.material = mesh.material.slice();
          mesh.material[slot] = clone;
        } else mesh.material = clone;
        applied.set(key, clone);
      }
    }
    return {entries, byMesh, apply, restore};
  }
  return {colors, limit, normalize, productForModel, preview};
});
