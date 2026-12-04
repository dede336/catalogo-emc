(function(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.emcModelColors = factory();
})(typeof window === 'undefined' ? globalThis : window, function() {
  const colors = Object.freeze({
    verde: ['Verde', '#20b84b'],
    lima: ['Verde limão siciliano / neon', '#bbf122'],
    laranja: ['Laranja neon', '#ff6900'],
    vermelho: ['Vermelho', '#dc252d'],
    azulEscuro: ['Azul escuro', '#000071'],
    azulClaro: ['Azul claro', '#55bff2'],
    rosa: ['Rosa neon', '#ff38aa'],
    preto: ['Preto', '#202024'],
    cinza: ['Cinza carpete', '#666666'],
    branco: ['Branco', '#ffffff'],
  });
  const previousColors = {verde:['Verde','#168449'],azulEscuro:['Azul escuro','#163a83'],cinza:['Cinza','#7d8289']};
  const version = 2;
  const colorAt = (color,paletteVersion) => (paletteVersion===1 && previousColors[color]) || colors[color];
  const limit = 120;
  const carpetUrl = '/assets/carpete-cinza.jpg';
  let carpetTexture;

  function loadCarpet(engine) {
    carpetTexture ??= new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => {
        const texture = new engine.bt(image);
        texture.colorSpace = 'srgb';
        texture.flipY = false;
        texture.wrapS = texture.wrapT = 1000; // RepeatWrapping
        texture.needsUpdate = true;
        resolve(texture);
      };
      image.onerror = () => reject(Error('Textura de carpete indisponível.'));
      image.src = carpetUrl;
    }).catch(error => { carpetTexture = undefined; throw error; });
    return carpetTexture;
  }

  function addCarpetUvs(mesh, engine) {
    const positions = mesh.geometry?.getAttribute('position');
    if (!positions?.count || !engine.gt) return null;
    const geometry = mesh.geometry.clone();
    geometry.computeBoundingBox();
    const {min,max} = geometry.boundingBox;
    const axes = ['x','y','z'].sort((a,b) => (max[b]-min[b])-(max[a]-min[a])).slice(0,2);
    const uv = new Float32Array(positions.count * 2);
    const getters = {x:'getX',y:'getY',z:'getZ'};
    axes.forEach((axis,index) => {
      const size = max[axis]-min[axis] || 1;
      for (let i=0; i<positions.count; i++) uv[i*2+index] = (positions[getters[axis]](i)-min[axis])/size;
    });
    geometry.setAttribute('uv',new engine.gt(uv,2));
    return geometry;
  }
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
  const textureSamples = new WeakMap();
  const neutralImages = new WeakMap();

  function pixels(image, limit) {
    const width = image?.width, height = image?.height;
    if (!width || !height || typeof document === 'undefined') return null;
    const scale = Math.min(1,limit/Math.max(width,height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1,Math.round(width*scale));
    canvas.height = Math.max(1,Math.round(height*scale));
    const context = canvas.getContext('2d',{willReadFrequently:true});
    if (!context) return null;
    try {
      context.drawImage(image,0,0,canvas.width,canvas.height);
      return {canvas,context,data:context.getImageData(0,0,canvas.width,canvas.height)};
    } catch {
      return null;
    }
  }

  function coloredTexture(texture) {
    const image = texture?.image;
    if (!image || typeof image !== 'object') return false;
    if (textureSamples.has(image)) return textureSamples.get(image);
    const sample = pixels(image,24);
    if (!sample) return false;
    let opaque=0, colored=0;
    const bytes = sample.data.data;
    for (let i=0;i<bytes.length;i+=4) {
      if (bytes[i+3]<80) continue;
      opaque++;
      const range = Math.max(bytes[i],bytes[i+1],bytes[i+2])-Math.min(bytes[i],bytes[i+1],bytes[i+2]);
      if (range>30) colored++;
    }
    const result = opaque>0 && colored>=opaque*.15;
    textureSamples.set(image,result);
    return result;
  }

  function neutralTexture(texture) {
    const image = texture.image;
    let neutral = neutralImages.get(image);
    if (!neutral) {
      const sample = pixels(image,1536);
      if (!sample) return null;
      const {canvas,context,data} = sample;
      const bytes = data.data;
      let total=0,count=0;
      const luma=i=>.2126*bytes[i]+.7152*bytes[i+1]+.0722*bytes[i+2];
      for (let i=0;i<bytes.length;i+=4) {
        if (bytes[i+3]<80) continue;
        total+=luma(i);
        count++;
      }
      const average=count?total/count:0;
      for (let i=0;i<bytes.length;i+=4) {
        const value=235+(luma(i)-average)*.55;
        bytes[i]=bytes[i+1]=bytes[i+2]=value;
      }
      context.putImageData(data,0,0);
      neutral=canvas;
      neutralImages.set(image,neutral);
    }
    const map=texture.clone();
    map.source=new texture.source.constructor(neutral);
    map.needsUpdate=true;
    return map;
  }

  function isTube(mesh) {
    if (!mesh.geometry?.computeBoundingBox) return false;
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    const {min,max}=mesh.geometry.boundingBox;
    const lengths=[max.x-min.x,max.y-min.y,max.z-min.z].sort((a,b)=>b-a);
    return lengths[0]>lengths[1]*3 && lengths[2]>lengths[1]*.45;
  }

  function coloredVertices(mesh, mat, slot) {
    const geometry = mesh.geometry;
    const colors = mat.vertexColors && geometry?.getAttribute('color');
    if (!colors || colors.itemSize < 3) return false;
    const indices = geometry.index;
    const ranges = Array.isArray(mesh.material) ?
      geometry.groups.filter(group => group.materialIndex === slot) :
      [{start:0,count:indices?.count ?? colors.count}];
    return ranges.some(({start,count}) => {
      const stride = Math.max(1, Math.ceil(count / 96));
      for (let i=start;i<start+count;i+=stride) {
        const vertex = indices ? indices.getX(i) : i;
        const r=colors.getX(vertex),g=colors.getY(vertex),b=colors.getZ(vertex);
        if (Math.max(r,g,b)-Math.min(r,g,b) >= .12) return true;
      }
      return false;
    });
  }

  function editable(mesh, mat, model, slot) {
    if (!mat?.color || mat.opacity < .85) return false;
    const normalize = label => (label ?? '').normalize('NFD').replace(/\p{Diacritic}/gu,'');
    const connector=/conex|connect|fitting|junction|coupler|abracadeira|emenda/i;
    const bareMetal=/galvaniz|cromad|chapado[_ -]?metal|(?:^|[^a-z])(?:aco|steel|chrome|aluminio|aluminum)(?:[^a-z]|$)/i;
    const frame=/metalon|chassis|estrutura[_ -]?metalica/i;
    const padding=/protect[_ -]?tube|protetor|protecao|espuma|acolcho|padding|padded|foam|revestimento|vinil|vinyl|capa[_ -]?(?:tubo|poste|barra)/i;
    const materialName = normalize(mat.name);
    const meshName = normalize(mesh.name);
    if (connector.test(materialName) || bareMetal.test(materialName)) return false;
    let wrapped = padding.test(materialName);
    for (let node=mesh;node && node!==model;node=node.parent) {
      const name = normalize(node.name);
      if (connector.test(name) || (bareMetal.test(name) && !padding.test(name))) return false;
      wrapped ||= padding.test(name);
    }
    if (wrapped) return true;
    if (frame.test(materialName) || frame.test(meshName)) return false;
    if (mat.metalness >= .65 && mat.roughness < .55) return false;
    const hsl=mat.color.getHSL({});
    return hsl.s>=.15 || coloredTexture(mat.map) || coloredVertices(mesh,mat,slot) ||
      (hsl.l<=.22 && mat.roughness>=.5 && (mat.metalness ?? 0)<.6 && isTube(mesh));
  }
  function parts(model) {
    const entries = new Map();
    const byMesh = new Map();
    let index = 0;
    model.traverse(mesh => {
      if (!mesh.isMesh || mesh.userData?.emcUvHalo) return;
      const meshIndex = index++;
      byMesh.set(mesh, meshIndex);
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      materials.forEach((mat, slot) => {
        if (editable(mesh, mat, model, slot)) entries.set(meshIndex + ':' + slot, {mesh, mat, slot});
      });
    });
    return {entries, byMesh};
  }
  const neon = new Set(['lima','laranja','azulClaro','rosa']);
  const glowSamples = new WeakMap();

  function neonColor(r,g,b) {
    if (g>=170 && r>=110 && Math.min(r,g)-b>=55 && g>=r*.92) return 'lima';
    if (r>=210 && g>=80 && g<=175 && r-g>=50 && b<=80) return 'laranja';
    if (b>=180 && g>=120 && Math.min(g,b)-r>=50) return 'azulClaro';
    if (r>=180 && b>=90 && Math.min(r,b)-g>=60) return 'rosa';
    return null;
  }

  function originalGlow(material) {
    const hex = material.color.getHex?.();
    if (Number.isInteger(hex)) {
      const key = neonColor(hex >> 16, (hex >> 8) & 255, hex & 255);
      if (key) return {key, textured:false};
    }
    const image = material.map?.image;
    if (!image || typeof image !== 'object') return null;
    if (!glowSamples.has(image)) {
      const data = pixels(image,24)?.data.data ?? [];
      const counts = new Map();
      let total = 0;
      for (let i=0;i<data.length;i+=4) {
        if (data[i+3]<80) continue;
        total++;
        const key=neonColor(data[i],data[i+1],data[i+2]);
        if (key) counts.set(key,(counts.get(key)??0)+1);
      }
      const key = [...counts].find(([,count])=>count>=total*.65)?.[0] ?? null;
      glowSamples.set(image,key);
    }
    const key=glowSamples.get(image);
    return key ? {key,textured:true} : null;
  }

  function uvSwitch(model, bar, apply) {
    const engine = window.__emc3d;
    let scene = model.parent;
    while (scene && !scene.isScene) scene = scene.parent;
    if (!scene || !engine?.be) return;
    let enabled = false;
    let original;
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.textContent = 'Luz UV';
    toggle.setAttribute('aria-pressed','false');
    toggle.onclick = () => {
      enabled = !enabled;
      if (enabled) {
        original=scene.background;
        scene.background=new engine.be('#292d33');
      } else {
        scene.background=original;
      }
      toggle.setAttribute('aria-pressed',String(enabled));
      toggle.textContent=enabled?'Luz UV ativa':'Luz UV';
      apply(enabled);
    };
    bar.append(toggle);
    return () => {
      if (enabled) scene.background=original;
      toggle.remove();
    };
  }

  function addHalo(mesh, slot, tint) {
    const engine = typeof window==='undefined' ? null : window.__emc3d;
    if (!engine?.HaloShader || !mesh.geometry?.getAttribute('normal')) return [];
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    const center = mesh.geometry.boundingBox.getCenter(new engine.L());
    const shared = Array.isArray(mesh.material);
    const hidden = shared ? new engine.dn({visible:false}) : null;
    const vertexShader = [
      'uniform vec3 center;',
      'uniform vec2 viewport;',
      'uniform float radius;',
      'varying float rim;',
      'void main(){',
      '  vec4 positionInView=modelViewMatrix*vec4(position,1.0);',
      '  vec4 clip=projectionMatrix*positionInView;',
      '  vec4 middle=projectionMatrix*modelViewMatrix*vec4(center,1.0);',
      '  vec3 facing=normalize(normalMatrix*normal);',
      '  vec2 radial=(clip.xy/clip.w-middle.xy/middle.w)*viewport;',
      '  vec2 edge=length(facing.xy)>0.12 ? facing.xy : radial;',
      '  vec2 direction=edge/max(length(edge),0.001);',
      '  clip.xy+=direction*radius*2.0*clip.w/viewport;',
      '  rim=1.0-abs(facing.z);',
      '  gl_Position=clip;',
      '}',
    ].join('\n');
    const fragmentShader = [
      'uniform vec3 tint;',
      'uniform float opacity;',
      'varying float rim;',
      'void main(){',
      '  gl_FragColor=vec4(tint,opacity*(0.45+0.55*rim));',
      '  #include <colorspace_fragment>',
      '}',
    ].join('\n');

    const layers = [[4,.34],[10,.18],[18,.08],[27,.033]];
    const halos = layers.map(([radius,opacity])=>{
      const uniforms = {
        center:{value:center},viewport:{value:{x:1,y:1}},radius:{value:radius},
        opacity:{value:opacity},tint:{value:new engine.be(tint)},
      };
      // Three's AdditiveBlending and DoubleSide keep the halo independent of the model surface.
      const material = new engine.HaloShader({uniforms,vertexShader,fragmentShader,transparent:true,
        blending:2,side:2,forceSinglePass:true,depthWrite:false,toneMapped:false});
      const materials=shared ? mesh.material.map((_,index)=>index===slot?material:hidden) : material;
      const halo=new engine.ot(mesh.geometry,materials);
      halo.userData.emcUvHalo=true;
      halo.raycast=()=>{};
      halo.frustumCulled=false;
      halo.renderOrder=mesh.renderOrder+1;
      halo.onBeforeRender=renderer=>{
        const canvas=renderer.domElement;
        uniforms.viewport.value.x=Math.max(1,canvas.clientWidth);
        uniforms.viewport.value.y=Math.max(1,canvas.clientHeight);
      };
      mesh.add(halo);
      return {halo,material};
    });
    const dispose=()=>{
      for (const {halo,material} of halos) { halo.removeFromParent();material.dispose(); }
      hidden?.dispose();
    };
    return [dispose];
  }

  function preview(model) {
    const {entries, byMesh} = parts(model);
    const original = new Map();
    const applied = new Map();
    const geometries = new Map();
    const textures = new Set();
    const halos = [];
    let lastState;
    function restore() {
      lastState = undefined;
      for (const dispose of halos.splice(0)) dispose();
      for (const [mesh, geometry] of geometries) {
        mesh.geometry.dispose();
        mesh.geometry = geometry;
      }
      geometries.clear();
      for (const [mesh, material] of original) mesh.material = material;
      for (const material of applied.values()) material.dispose();
      for (const texture of textures) texture.dispose();
      textures.clear();
      original.clear();
      applied.clear();
    }
    function apply(palette, paletteVersion = version, uv = false) {
      const state=JSON.stringify([palette ?? {},paletteVersion,uv]);
      if (state===lastState) return;
      restore();
      lastState=state;
      const keys = uv ? entries.keys() : Object.keys(palette ?? {});
      for (const key of keys) {
        const part = entries.get(key);
        if (!part) continue;
        const {mesh, mat, slot} = part;
        const color = Object.hasOwn(colors,palette?.[key]) ? palette[key] : null;
        const glow = uv ? color ? (neon.has(color) ? {key:color,textured:false} : null) : originalGlow(mat) : null;
        if (!color && !glow) continue;
        if (!original.has(mesh)) original.set(mesh, mesh.material);
        const clone = mat.clone();
        if (color) {
          clone.color.set(colorAt(color,paletteVersion)[1]);
          if (paletteVersion > 1) clone.vertexColors = false;
        }
        if (glow && clone.emissive) {
          const tint = colorAt(glow.key,paletteVersion)[1];
          clone.emissive.set(glow.textured ? '#ffffff' : tint);
          clone.emissiveMap = glow.textured ? clone.map : null;
          clone.emissiveIntensity = 1.9;
          clone.needsUpdate = true;
        }
        if (Array.isArray(mesh.material)) {
          mesh.material = mesh.material.slice();
          mesh.material[slot] = clone;
        } else mesh.material = clone;
        applied.set(key, clone);
        if (glow) halos.push(...addHalo(mesh,slot,colorAt(glow.key,paletteVersion)[1]));
        if (color && paletteVersion!==1 && color!=='cinza' && coloredTexture(mat.map)) {
          const texture=neutralTexture(mat.map);
          if (texture) {
            clone.map=texture;
            clone.needsUpdate=true;
            textures.add(texture);
          }
        }
        const engine = typeof window !== 'undefined' ? window.__emc3d : undefined;
        if (color==='cinza' && paletteVersion!==1 && engine?.bt && mesh.geometry?.getAttribute) {
          loadCarpet(engine).then(texture => {
            if (applied.get(key)!==clone) return;
            if (!mesh.geometry.getAttribute('uv')) {
              const geometry = addCarpetUvs(mesh,engine);
              if (!geometry) return;
              geometries.set(mesh,mesh.geometry);
              mesh.geometry = geometry;
            }
            clone.map = texture;
            clone.color.set('#ffffff');
            if (typeof clone.roughness==='number') clone.roughness = .9;
            if (typeof clone.metalness==='number') clone.metalness = 0;
            if (clone.emissive && clone.emissiveIntensity > 0) {
              clone.emissiveMap = null;
              clone.emissiveIntensity = 0;
            }
            clone.needsUpdate = true;
          }).catch(error=>console.warn(error.message));
        }
      }
    }
    return {entries, byMesh, apply, restore};
  }
  return {colors, colorAt, version, carpetUrl, limit, normalize, productForModel, preview, uvSwitch};
});
