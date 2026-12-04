(async () => {
  try {
    const admin = fetch('/api/session',{cache:'no-store'})
      .then(async res=>res.ok && (await res.json()).role==='admin').catch(()=>false);
    const engine = window.__emc3d;
    const palette = window.emcModelColors;
    const addDimensions = window.emcAddDimensions;
    if (!engine?.Ray || !palette || !addDimensions) return;

    const style = document.createElement('style');
    style.textContent = '.emc-color-panel{position:absolute;top:max(60px,10vh);right:.75rem;z-index:150;max-width:min(21rem,calc(100% - 1.5rem));padding:.85rem;background:#142b3b;color:#f4f9fb;border:1px solid #9cc3d5;border-radius:.7rem;font:16px system-ui}.emc-color-panel[hidden]{display:none!important}.emc-color-panel header{position:static!important;display:flex;justify-content:space-between;align-items:center;gap:.5rem}.emc-color-panel p{margin:.5rem 0}.emc-color-panel .color-options{display:grid;grid-template-columns:repeat(5,1fr);gap:.35rem;margin:.65rem 0}.emc-color-panel button{min-height:44px;padding:.35rem .5rem;border:1px solid #7c9ba8;border-radius:.4rem;background:#244458;color:inherit;font:600 .9rem system-ui;cursor:pointer}.emc-color-panel .color-options button{border:2px solid #a2b7c4}.emc-color-panel button:disabled{opacity:.5;cursor:default}.emc-color-panel .color-actions{display:flex;flex-wrap:wrap;gap:.4rem}.emc-color-heading{display:flex;align-items:center;gap:.55rem}.emc-color-heading canvas{width:34px;height:34px;flex:none}';
    document.head.append(style);

    function button(label, action) {
      const el = document.createElement('button');
      el.type = 'button';
      el.textContent = label;
      el.onclick = action;
      return el;
    }

    let iconPixels;
    function headerIcon() {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 96;
      canvas.setAttribute('aria-hidden','true');
      iconPixels ??= new Promise(resolve=>{
        const image = new Image();
        image.onload=()=>{
          try {
            const context=canvas.getContext('2d',{willReadFrequently:true});
            const size=canvas.width;
            context.drawImage(image,0,0,size,size);
            const frame=context.getImageData(0,0,size,size),data=frame.data,visited=new Uint8Array(size*size);
            const queue=[];
            function add(index) {
              if (visited[index]) return;
              visited[index]=1;
              const i=index*4;
              const hi=Math.max(data[i],data[i+1],data[i+2]),lo=Math.min(data[i],data[i+1],data[i+2]);
              if (data[i+3] && (lo<223 || hi-lo>22)) return;
              data[i+3]=0;
              queue.push(index);
            }
            for(let i=0;i<size;i++){
              add(i);add(size*(size-1)+i);add(size*i);add(size*i+size-1);
            }
            for(let p=0;p<queue.length;p++){
              const index=queue[p],x=index%size;
              if(x>0)add(index-1);
              if(x<size-1)add(index+1);
              if(index>=size)add(index-size);
              if(index<size*(size-1))add(index+size);
            }
            resolve(frame);
          } catch {resolve(null);}
        };
        image.onerror=()=>resolve(null);
        image.src='/assets/icone-editar-cores.png';
      });
      iconPixels.then(frame=>{if(frame)canvas.getContext('2d').putImageData(frame,0,0);});
      return canvas;
    }

    function editor(n, model, camera, container, bar) {
      const selectedModel = () => n === 'vila-do-sol'
        ? (container.querySelector('[data-baby-variant="2"][aria-pressed="true"]') ? 'playgroundbaby2' : 'playgroundbaby')
        : String(n);
      if (!palette.productForModel(selectedModel()) || bar.querySelector('[data-edit-colors]')) return;

      const canPaint = palette.preview(model);
      let assignments = {};
      const undoStack = [];

      function remember() {
        undoStack.push({...assignments});
        if (undoStack.length>100) undoStack.shift();
      }
      let selected;
      let pointer;
      let uvEnabled = false;
      const panel = document.createElement('aside');
      panel.className = 'emc-color-panel';
      panel.hidden = true;
      panel.setAttribute('aria-label','Personalizar cores');
      const header = document.createElement('header');
      const heading = document.createElement('strong');
      heading.textContent = 'Personalizar cores';
      const instructions = document.createElement('p');
      instructions.setAttribute('role','status');
      const options = document.createElement('div');
      options.className = 'color-options';
      const actions = document.createElement('div');
      actions.className = 'color-actions';

      const close = button('Fechar', () => {
        panel.hidden = true;
        assignments = {};
        undoStack.length = 0;
        canPaint.apply(assignments,undefined,uvEnabled);
        selected = undefined;
        toggle.focus();
      });
      const headingGroup = document.createElement('div');
      headingGroup.className = 'emc-color-heading';
      headingGroup.append(headerIcon(),heading);
      header.append(headingGroup,close);

      const swatches = Object.entries(palette.colors).map(([id,[label,hex]]) => {
        const swatch = button('', () => {
          if (!selected || assignments[selected]===id) return;
          if (!Object.hasOwn(assignments,selected) && Object.keys(assignments).length >= palette.limit) {
            instructions.textContent = 'Limite de peças selecionadas atingido.';
            return;
          }
          remember();
          assignments[selected] = id;
          update('Cor aplicada à peça: ' + label + '.');
        });
        swatch.style.background = hex;
        if (id==='cinza') swatch.style.backgroundImage = 'url('+palette.carpetUrl+')';
        swatch.title = label;
        swatch.setAttribute('aria-label',label);
        return swatch;
      });
      options.append(...swatches);

      const undo = button('↶ Desfazer', () => {
        if (!undoStack.length) return;
        assignments = undoStack.pop();
        update('Última alteração desfeita.');
      });
      undo.title = 'Desfazer a última alteração de cor';
      const resetPiece = button('Cor original da peça', () => {
        remember();
        delete assignments[selected];
        update('Peça voltou à cor original.');
      });
      const resetAll = button('Clássico', () => {
        remember();
        assignments = {};
        update('Cores originais restauradas.');
      });
      const share = button('Link por 3 dias', async () => {
        share.disabled = true;
        try {
          const response = await fetch('/api/share',{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({model:selectedModel(),colors:assignments})});
          if (!response.ok) throw Error(await response.text());
          const {path} = await response.json();
          link.value = new URL(path,location.origin).href;
          output.hidden = false;
          link.focus();
          link.select();
          instructions.textContent = 'Link criado. Ele fica salvo no histórico de 3D.';
        } catch (error) {
          instructions.textContent = error.message || 'Não foi possível gerar o link.';
        } finally {
          share.disabled = !Object.keys(assignments).length;
        }
      });
      const sale = button('Usar na venda', () => {
        const modelId = selectedModel();
        location.assign('/vendas?' + new URLSearchParams({modo:'venda',modelo:palette.productForModel(modelId),
          modeloCor:modelId,cores:JSON.stringify(assignments)}));
      });
      actions.append(undo,resetPiece,resetAll,share,sale);

      const output = document.createElement('div');
      output.hidden = true;
      const link = document.createElement('input');
      link.type = 'url';
      link.readOnly = true;
      link.style.width = '100%';
      link.setAttribute('aria-label','Link do 3D personalizado');
      const copy = button('Copiar link',async () => {
        try { await navigator.clipboard.writeText(link.value);instructions.textContent = 'Link copiado.'; }
        catch { link.focus();link.select(); }
      });
      output.append(link,copy);
      panel.append(header,instructions,options,actions,output);

      function update(message) {
        canPaint.apply(assignments,undefined,uvEnabled);
        const hasColors = Boolean(Object.keys(assignments).length);
        for (const swatch of swatches) swatch.disabled = !selected;
        undo.disabled = !undoStack.length;
        resetPiece.disabled = !Object.hasOwn(assignments,selected);
        resetAll.disabled = share.disabled = sale.disabled = !hasColors;
        instructions.textContent = message;
      }

      function down(event) {
        if (!panel.hidden && event.target.matches('canvas')) pointer = [event.clientX,event.clientY,event.pointerId];
      }
      function up(event) {
        if (panel.hidden || !pointer || pointer[2] !== event.pointerId) return;
        const [x,y] = pointer;
        pointer = undefined;
        if (!event.target.matches('canvas') || Math.hypot(event.clientX-x,event.clientY-y) > 7) return;
        const bounds = event.target.getBoundingClientRect();
        model.updateWorldMatrix(true,true);
        camera.updateWorldMatrix(true,false);
        const origin = camera.getWorldPosition(new engine.L());
        const direction = new engine.L((event.clientX-bounds.left)/bounds.width*2-1,
          1-(event.clientY-bounds.top)/bounds.height*2,.5).unproject(camera).sub(origin).normalize();
        const raycaster = {ray:new engine.Ray(origin,direction),near:0,far:camera.far,camera};
        const hits = [];
        model.traverseVisible(mesh => {
          if (mesh.isMesh && mesh.layers.test(camera.layers)) mesh.raycast(raycaster,hits);
        });
        hits.sort((a,b)=>a.distance-b.distance);
        let hit, key;
        for (const candidate of hits) {
          const {object,face} = candidate;
          const slot = face?.materialIndex ?? 0;
          const material = Array.isArray(object.material) ? object.material[slot] : object.material;
          if (material?.visible === false || material?.opacity === 0) continue;
          hit ??= candidate;
          const part = canPaint.byMesh.get(object) + ':' + slot;
          if (canPaint.entries.has(part)) {
            key = part;
            break;
          }
          // A strand in front of the model should not intercept clicks through a net.
          if (!/(?:^|[^a-z])(?:rede|net(?:ting)?|tela[ _-]+vazada)(?:[^a-z]|$)/i.test(object.name + ' ' + material?.name)) break;
        }
        selected = key;
        update(selected ? 'Peça selecionada. Escolha a cor.' :
          hit ? 'Essa peça mantém a cor original.' : 'Toque em uma peça colorida do brinquedo.');
      }

      const toggle = button('Personalizar cores', () => {
        panel.hidden = false;
        output.hidden = true;
        update(canPaint.entries.size ? 'Toque em uma peça colorida do brinquedo.' : 'Este modelo não tem peças coloridas editáveis.');
      });
      toggle.dataset.editColors = '';
      bar.append(toggle);
      const releaseUv = palette.uvSwitch(selectedModel(),model,bar,enabled=>{
        uvEnabled=enabled;
        update(enabled?'Luz UV ativa.':'Luz normal restaurada.');
      });
      container.append(panel);
      container.addEventListener('pointerdown',down);
      container.addEventListener('pointerup',up);

      return () => {
        releaseUv?.();
        canPaint.restore();
        panel.remove();
        toggle.remove();
        container.removeEventListener('pointerdown',down);
        container.removeEventListener('pointerup',up);
      };
    }

    window.emcAddDimensions = function(n,model,camera,container,bar) {
      const release = addDimensions.apply(this,arguments);
      if (!model || !camera || !container || !bar) return release;
      let released = false;
      let cleanup;
      admin.then(allowed=>{
        if (allowed && !released) cleanup = editor(n,model,camera,container,bar);
      }).catch(error=>console.error('Paleta de cores indisponível:',error.message));
      return () => {
        released = true;
        cleanup?.();
        if (typeof release === 'function') release();
      };
    };
  } catch (error) {
    console.error('Paleta de cores indisponível:',error.message);
  }
})();
