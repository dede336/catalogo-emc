(() => {
  const model = new URLSearchParams(location.search).get('modelo');
  if (!model) return;

  function controls(id) {
    if (id === 'cama-2m') return ['categoriaPlay', '#abrirCama2m', 'mcama2mstart'];
    if (id === 'diversos-playground-baby') return ['categoriaDiversos', '#abrirVilaSol', 'babyOpen3D'];
    const match = /^(play|tramp|ext)-(\d+)$/.exec(id);
    if (!match) return;
    const [, category, number] = match;
    if (category === 'play') {
      return ['categoriaPlay', '#abrirModelo' + number, number === '1' ? 'iniciarPasseio' : 'm' + number + 'start'];
    }
    if (category === 'tramp') return ['categoriaTramp', '[data-lote="tramp' + number + '"]', 'loteOpen3D'];
    return ['categoriaExterna', '[data-ext="' + number + '"]', 'extOpen3D'];
  }

  async function waitFor(check, timeout) {
    const deadline = Date.now() + timeout;
    while (!check() && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 80));
    }
    return check();
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const target = controls(model);
    if (!target) return;
    const [categoryId, cardSelector, openId] = target;
    const category = document.getElementById(categoryId);
    const card = document.querySelector('#catalogo ' + cardSelector);
    const open = document.getElementById(openId);
    if (!category || !card || !open) return;

    const ready = await waitFor(() => document.body.classList.contains('catalog-auth') &&
      !category.disabled && !card.disabled && !card.hidden, 8000);
    if (!ready) return;
    category.click();
    card.click();
    if (await waitFor(() => !open.disabled && open.getClientRects().length > 0, 45000)) open.click();
  }, {once:true});
})();
