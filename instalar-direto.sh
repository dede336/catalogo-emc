#!/usr/bin/env bash
set -euo pipefail
cd /home/ubuntu/catalogo-emc-site
ref=$(git rev-parse --verify "$1^{commit}")
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
echo "Preparando montador e modelos 3D..."
for i in {000..026}; do
 git cat-file blob "$ref:montador-emc/parte-$i" || exit 1
done > "$work/original.html"
echo "d16b8ea15fc84c42094316ab1e9a9ea9fb589ed82fcf7570864e96dfcdf0d2d0  $work/original.html" | sha256sum -c -
cat > "$work/admin.cjs" <<'PATCH'
const fs=require('fs')
const read=f=>fs.readFileSync(f,'utf8'),write=(f,s)=>fs.writeFileSync(f,s)
let conta=read('public/conta.html')
if(!conta.includes('id="emcMontadorLink"')){
 const anchor='<a id="colorHistoryLink"',check="get('colorHistoryLink').hidden = role!=='admin'"
 if(!conta.includes(anchor)||!conta.includes(check))throw Error('Página de conta incompatível')
 conta=conta.replace(anchor,'<a id="emcMontadorLink" class="button" href="/api/personalizados/painel" hidden>Montador de Área Externa</a>\n  '+anchor).replace(check,"get('emcMontadorLink').hidden = "+check)
}
write('public/conta.html',conta)
write('public/index.html',read('public/index.html').replace('/personalizados.js?v=1','/personalizados.js?v=2'))
let viewer=read('montador-emc.html')
new (require('vm').Script)(viewer.split('<script>').at(-1).split('</script>')[0])
const start=viewer.lastIndexOf('Ss();\n(async()=>')
if(start<0)throw Error('Versão incompatível')
viewer=viewer.slice(0,start)
 .replace(/<dialog id="metaEMC"[\s\S]*?<\/dialog>/,'')
 .replace(/<button id="publishEMC"[^>]*>Concluir<\/button>/,'')
 .replace('<head>',`<head><style>body header,.work aside,#view>*:not(canvas){display:none!important}#view{position:fixed!important;inset:0!important;width:100%!important;height:100%!important}</style>`)
 .replace(/motionCanvas\.addEventListener\([^\n]+,true\);/g,'')
 .replace('Lt.domElement.addEventListener("pointerdown",s=>{vc=', 'if(false)Lt.domElement.addEventListener("pointerdown",s=>{vc=')
 .replace('Lt.domElement.addEventListener("pointerup",s=>{!vc','if(false)Lt.domElement.addEventListener("pointerup",s=>{!vc')
 +`Ss();
window.addEventListener('keydown',e=>e.stopImmediatePropagation(),true);
for(const node of document.querySelectorAll('header,aside,#view>*:not(canvas)'))node.inert=true;
(async()=>{
 const r=await fetch(location.pathname.replace(/ver$/,'dados'),{cache:'no-store'});
 if(!r.ok)throw Error();
 const item=await r.json();
 await rp(Ux(item.project));vi(null);Ss()
})().catch(()=>alert('Projeto indisponível. Volte ao catálogo.'))
})();</script></body></html>`
if(!viewer.includes('body header,.work aside'))throw Error('Falha ao preparar visualização')
new (require('vm').Script)(viewer.split('<script>').at(-1).split('</script>')[0])
write('visualizador-emc.html',viewer)

write("personalizados.cjs","const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto')\nconst dir=process.env.EMC_PROJECTS_DIR||path.join(require('node:os').homedir(),'.config','catalogo-emc','personalizados')\nconst base='/api/personalizados'\nmodule.exports=async function(req,res,url,accounts){\n if(url!==base&&!url.startsWith(base+'/'))return false\n const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(data));return true}\n try{\n  const {admin,products}=await accounts.diversosAccess(req)\n  const hidePrice=!admin&&(await accounts.profile(req))?.emcRole===\"producao\"\n  const key=url.slice(base.length+1)\n  if(!admin&&(!products.includes('personalizados')||req.method!=='GET'||key==='novo'))return send(403,{})\n  if(key==='painel'){\n   if(!admin||req.method!=='GET')return send(403,{})\n   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Frame-Options':'SAMEORIGIN'}).end(\"<!doctype html><html lang=\\\"pt-BR\\\"><meta charset=\\\"utf-8\\\"><meta name=\\\"viewport\\\" content=\\\"width=device-width, initial-scale=1\\\"><title>Montador de Área Externa | EMC</title>\\n<style>*{box-sizing:border-box}body{background:#102331;color:#fff;font:16px system-ui;margin:auto;max-width:1150px;padding:28px 5%}a{color:#9de7d5}button{font:inherit;border:none;border-radius:10px;cursor:pointer;padding:10px 16px;margin:3px}dialog button{margin:0}iframe{border:none}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,270px),1fr));gap:18px}.grid>div{background:#1c3949;border-radius:16px;padding:14px;text-align:center}.tile{margin:0;background:white;color:#14394b}.tile img{width:100%;height:180px;object-fit:contain}.tiletext>*{display:block;margin:.45rem;overflow-wrap:anywhere}.grid .back:last-child{color:#9b1c29;background:#ffe1dd}#notice{color:#9de7d5;text-align:center}</style>\\n<a href=\\\"/conta\\\">← Administração</a><h1>Montador de Área Externa</h1><div id=\\\"tools\\\"></div><p id=\\\"notice\\\" role=\\\"status\\\"></p><section id=\\\"listaDiversos\\\"><h2>Publicações em Diversos</h2><div class=\\\"grid\\\"></div></section><script>(()=>{\\nconst api='/api/personalizados',by=id=>document.getElementById(id)\\nlet timer,started=false,seq=0\\nfunction button(label,click){\\n const b=document.createElement('button')\\n b.type='button';b.className='back';b.textContent=label;b.onclick=click\\n return b\\n}\\nfunction openModel(key){\\n const d=document.createElement('dialog'),frame=document.createElement('iframe')\\n d.style='width:100vw;height:100dvh;max-width:none;max-height:none;border:none;padding:0;background:#102637;color:white'\\n frame.style='display:block;width:100%;height:calc(100% - 42px);border:none'\\n frame.src=api+'/'+key\\n const close=()=>{window.removeEventListener('message',saved);d.remove();refresh()}\\n function saved(e){if(e.origin===location.origin&&e.source===frame.contentWindow&&e.data==='emc-publicado'){close();by(\\\"notice\\\").textContent=\\\"Publicado em Diversos.\\\"}}\\n window.addEventListener('message',saved)\\n const back=button('← Voltar à administração',()=>d.close())\\n back.style='height:42px;background:transparent;color:white;border:none;padding:0 20px;cursor:pointer'\\n d.onclose=close;d.append(back,frame);document.body.append(d);d.showModal()\\n}\\nasync function refresh(){\\n const n=++seq\\n clearTimeout(timer)\\n const grid=by('listaDiversos').querySelector('.grid')\\n let info\\n try{const r=await fetch(api,{cache:'no-store'});if(r.ok)info=await r.json()}catch{}\\n if(n!==seq)return\\n grid.querySelectorAll('[data-montagem]').forEach(x=>x.remove())\\n by('novoExterno')?.remove()\\n if(!info||!info.admin){location.replace('/conta');return}\\n const {admin,items}=info\\n if(admin){\\n  const add=button('+ Personalizar brinquedo 3D',()=>openModel('novo'))\\n  add.id='novoExterno';add.style='background:#007d73;color:white;padding:12px 18px;border-radius:12px;margin:8px auto;display:block'\\n  by('tools').append(add)\\n }\\n let delay=60000\\n for(const {id,title,cents,until} of items){\\n  const expired=until&&until<=Date.now()\\n  if(expired&&!admin)continue\\n  if(until&&!expired)delay=Math.min(delay,until-Date.now()+100)\\n  const box=document.createElement('div')\\n  box.dataset.montagem=id\\n  const card=button('',()=>openModel(id+'/ver'))\\n  card.className='tile';card.style='width:100%;height:auto'\\n  card.innerHTML='<span class=\\\"visual\\\"><img loading=\\\"lazy\\\" alt=\\\"\\\"></span><span class=\\\"tiletext\\\"><strong></strong><small>Visualizar em 3D →</small></span>'\\n  card.querySelector('img').src=api+'/'+id+'/foto'\\n  card.querySelector('strong').textContent=cents==null?title:title+' · '+(cents/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})\\n  box.append(card)\\n  if(admin){\\n   const status=document.createElement('p')\\n   status.textContent=expired?'Expirado · fora do catálogo':until?'Até '+new Date(until).toLocaleString('pt-BR'):'Permanente'\\n   box.append(status,button('Editar',()=>openModel(id+'/editar')),button('Excluir',async()=>{\\n    if(!confirm('Excluir definitivamente “'+title+'”?'))return\\n    try{if(!(await fetch(api+'/'+id,{method:'DELETE',headers:{'X-EMC':'1'}})).ok)throw Error();refresh()}catch{alert('Não foi possível excluir.')}\\n   }))\\n  }\\n  grid.prepend(box)\\n }\\n timer=setTimeout(refresh,Math.max(500,delay))\\n}\\nrefresh()\\nwindow.addEventListener('pageshow',()=>{if(started)refresh()})\\n})()\\n</script></html>\")\n   return true\n  }\n  if(key.includes('/')&&!/^[a-f0-9]{32}\\/(ver|editar|dados|foto)$/.test(key))return send(404,{})\n  fs.mkdirSync(dir,{recursive:true,mode:0o700})\n  const file=id=>path.join(dir,id+'.json')\n  function read(id){\n   if(!/^[a-f0-9]{32}$/.test(id)||!fs.existsSync(file(id)))return\n   const item=JSON.parse(fs.readFileSync(file(id),'utf8'))\n   if(admin||!item.until||item.until>Date.now())return item\n  }\n  if(req.method==='GET'){\n   if(!key){\n    const items=[]\n    for(const name of fs.readdirSync(dir)){\n     if(!name.endsWith('.json'))continue\n     const item=read(name.slice(0,-5))\n     if(item){const {id,title,cents,until}=item;items.push({id,title,cents:hidePrice?undefined:cents,until})}\n    }\n    return send(200,{admin,items})\n   }\n   const [id,action,extra]=key.split('/')\n   const item=read(id)\n   if(extra||(!item&&key!=='novo'))return send(404,{})\n   if(action==='foto'){\n    res.writeHead(200,{'Content-Type':'image/webp','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}).end(Buffer.from(item.photo,'base64'));return true\n   }\n   if(action==='dados')return send(200,{...item,cents:hidePrice?undefined:item.cents,photo:undefined})\n   if(action==='editar'&&!admin)return send(403,{})\n   if(!['editar','ver'].includes(action)&&key!=='novo')return send(404,{})\n   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Frame-Options':'SAMEORIGIN'})\n   fs.createReadStream(path.join(__dirname,action==='ver'?'visualizador-emc.html':'montador-emc.html')).on('error',()=>res.destroy()).pipe(res);return true\n  }\n  if(req.headers['x-emc']!=='1'||(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host))return send(403,{})\n  if(key&&!read(key))return send(404,{})\n  if(req.method==='DELETE'&&key){fs.unlinkSync(file(key));return send(200,{ok:true})}\n  if(req.method!=='POST')return send(405,{})\n  let bytes=0,parts=[]\n  for await(const part of req){if((bytes+=part.length)>950000)return send(413,{});parts.push(part)}\n  let data\n  try{data=JSON.parse(Buffer.concat(parts))}catch{return send(400,{})}\n  const {title,cents,until,project,photo}=data||{}\n  if(typeof title!=='string'||!title.trim()||title.length>100||!Number.isSafeInteger(cents)||cents<1||\n     (until!==null&&(!Number.isSafeInteger(until)||until<=Date.now()||until>8640000000000000))||\n     !Array.isArray(project?.objects)||!project.objects.length||project.format!=='EMC-EXTERNO'||\n     typeof photo!=='string'||!/^UklGR[A-Za-z0-9+/]+=*$/.test(photo)||Buffer.from(photo,'base64').toString('ascii',8,12)!=='WEBP')return send(400,{})\n  if(key&&!read(key))return send(404,{})\n  const id=key||crypto.randomBytes(16).toString('hex'),tmp=file(id)+'.tmp'\n  fs.writeFileSync(tmp,JSON.stringify({id,title:title.trim(),cents,until,project,photo}),{mode:0o600})\n  fs.renameSync(tmp,file(id))\n  return send(200,{id})\n }catch(e){console.error('Personalizados',e.message);return send(500,{})}\n}\n")

write("public/personalizados.js","(()=>{\nconst api='/api/personalizados',by=id=>document.getElementById(id)\nlet timer,started=false,seq=0\nfunction button(label,click){\n const b=document.createElement('button')\n b.type='button';b.className='back';b.textContent=label;b.onclick=click\n return b\n}\nfunction openModel(key){\n const d=document.createElement('dialog'),frame=document.createElement('iframe')\n d.style='width:100vw;height:100dvh;max-width:none;max-height:none;border:none;padding:0;background:#102637;color:white'\n frame.style='display:block;width:100%;height:calc(100% - 42px);border:none'\n frame.src=api+'/'+key\n const close=()=>{d.remove();refresh()}\n const back=button('← Voltar ao catálogo',()=>d.close())\n back.style='height:42px;background:transparent;color:white;border:none;padding:0 20px;cursor:pointer'\n d.onclose=close;d.append(back,frame);document.body.append(d);d.showModal()\n}\nasync function refresh(){\n const n=++seq\n clearTimeout(timer)\n const grid=by('listaDiversos').querySelector('.grid')\n let info\n try{const r=await fetch(api,{cache:'no-store'});if(r.ok)info=await r.json()}catch{}\n if(n!==seq)return\n grid.querySelectorAll('[data-montagem]').forEach(x=>x.remove())\n if(!info)return\n const {items}=info\n let delay=60000\n for(const {id,title,cents,until} of items){\n  const expired=until&&until<=Date.now()\n  if(expired)continue\n  if(until&&!expired)delay=Math.min(delay,until-Date.now()+100)\n  const box=document.createElement('div')\n  box.dataset.montagem=id\n  const card=button('',()=>openModel(id+'/ver'))\n  card.className='tile';card.style='width:100%;height:auto'\n  card.innerHTML='<span class=\"visual\"><img loading=\"lazy\" alt=\"\"></span><span class=\"tiletext\"><strong></strong><small>Visualizar em 3D →</small></span>'\n  card.querySelector('img').src=api+'/'+id+'/foto'\n  card.querySelector('strong').textContent=cents==null?title:title+' · '+(cents/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})\n  box.append(card)\n  grid.prepend(box)\n }\n timer=setTimeout(refresh,Math.max(500,delay))\n}\ndocument.addEventListener('emc-catalog-ready',()=>{started=true;refresh()})\nwindow.addEventListener('pageshow',()=>{if(started)refresh()})\n})()\n")
PATCH

service=catalogo-emc.service
[[ "$(systemctl show "$service" -p WorkingDirectory --value)" == "$PWD" ]]
systemctl is-active --quiet "$service"
sudo -n true
base=$(mktemp -d "$HOME/emc-backup.XXXXXXXX")
echo "Backup em $base"
git show "$ref:instalar-montador.cjs" > "$base/install.cjs"
echo "313b597d20837b0a6dfc4becdd93207da01e66a569985ee2350e1261423280ec  $base/install.cjs" | sha256sum -c -
original=(server.cjs diversos.cjs public/index.html public/conta.html)
new=()
for f in montador-emc.html personalizados.cjs public/personalizados.js visualizador-emc.html; do
 if [[ -L "$f" ]]; then echo "Link inesperado em $f"; exit 1; fi
 if [[ -f "$f" ]]; then original+=("$f"); else new+=("$f"); fi
done
mkdir -p "$base/stage/public"
cp -p --parents "${original[@]}" "$base/"
cp -p --parents server.cjs diversos.cjs public/index.html public/conta.html "$base/stage/"
sed -i 's@/personalizados.js?v=2@/personalizados.js?v=1@g' "$base/stage/public/index.html"
(
 cd "$base/stage"
 node "$base/install.cjs" "$work/original.html"
 node "$work/admin.cjs"
 node <<'FIXDOCK'
const fs=require('fs'),file='montador-emc.html'
let src=fs.readFileSync(file,'utf8')
function change(from,to){
 if(src.split(from).length!==2)throw Error('Trecho incompatível: '+from)
 src=src.replace(from,()=>to)
}
change('return original || (referencePorts[key] || []).includes(slot);',`const exact=[recipe.kind,support.template.entry.name,piece.template.entry.name].join('|');
  return original || (referencePorts[exact] || referencePorts[key] || []).includes(slot);`)
change('for (const p of normalMounts(item,support)) add(p);',`if(item.template.dock?.kind==='edge'){
        const choices=allMountPoses(item,support).filter(p=>knownPort(item,support,p.slot));
        if(choices.length){
        const blockers=new Map();
        function block(slot,other){
          if(!blockers.has(slot))blockers.set(slot,new Set());
          blockers.get(slot).add(other);
        }
        for(const other of jt){
          if(other===item || !other.link)continue;
          if(other.link.target===support.id)block(other.link.slot,other);
          else if(other.template.secondaryPort && tunnelConnector(other)){
            for(const across of tunnelPoses(other,support,true,true,false)){
              if(across.distance<.065)block(across.slot,other);
            }
          }
        }
        for(const p of choices){
          p.blocking=Array.from(blockers.get(p.slot)||[]);
          p.occupied=p.blocking.length>0;
          add(vertical?{...p,vertical:true}:levelPose(item,p));
        }
        }
      }else{
        for(const p of normalMounts(item,support))add(p);
      }`)
new (require('vm').Script)(src.split('<script>').at(-1).split('</script>')[0])
fs.writeFileSync(file,src)
FIXDOCK
 node <<'PUBLISH'
const fs=require('fs'),vm=require('vm')
const path='montador-emc.html',server='personalizados.cjs'
let html=fs.readFileSync(path,'utf8'),api=fs.readFileSync(server,'utf8')
function edit(a,b){
 if(html.split(a).length!==2)throw Error(a)
 html=html.replace(a,()=>b)
}
edit('disabled>Concluir</button>','disabled>Publicar em Diversos</button>')
edit('#publishEMC{background:#047566;color:white;order:-1}',`header #publishEMC,#metaEMC button[name=publish]{background:#c0f451;color:#122e23;border:1px solid #99d342;font-weight:800;order:-1}
#metaEMC button[name=publish]{order:0}
#metaEMC h2{color:#18382e;margin:0}
#metaEMC label{color:#18382e}
#metaEMC #copyRow{display:flex;align-items:center}
#metaEMC #copyRow[hidden]{display:none}
#metaEMC #copyRow input{width:18px;height:18px}
#metaEMC #coverEMC{max-height:20vh}`)
edit('<button class="primary" name="publish">','<label id="copyRow" hidden><input type="checkbox" name="asCopy">Publicar uma cópia e manter o original</label><button class="primary" name="publish">')
edit(' finish.disabled=false',` if(id){
  ce('copyRow').hidden=false
  const label=()=>{fields.publish.textContent=fields.asCopy.checked?'Publicar cópia em Diversos':'Atualizar em Diversos'}
  fields.asCopy.onchange=label
  label()
 }
 finish.disabled=false`)
edit('fetch(api+id,{method:',"fetch(api+(fields.asCopy.checked?'':id),{method:")
edit('fields.price.value.trim().replace', "fields.price.value.trim().replace(/^(?:R\\$\\s*)?/i,'').replace(/\\.(?=\\d{3}(?:\\.|,|$))/g,'').replace")
edit('pattern="[0-9]+([,.][0-9]{1,2})?"','pattern="(R\\$\\s*)?([0-9]+|[0-9]{1,3}(\\.[0-9]{3})+)([,.][0-9]{1,2})?"')
new vm.Script(html.split('<script>').at(-1).split('</script>')[0])
const start=api.indexOf('"<!doctype html>'),end=api.indexOf('")\n',start)+1
let panel=JSON.parse(api.slice(start,end))
if(!panel.includes('d.append(back,frame)'))throw Error('Painel incompatível')
panel=panel.replace('d.append(back,frame)',`const bar=document.createElement('div')
 bar.style='height:42px;display:flex;align-items:center;justify-content:space-between;gap:4px;padding:0 8px'
 back.textContent='← Voltar'
 back.style.padding='0 6px'
 bar.append(back)
 if(key==='novo'||key.endsWith('/editar')){
  const publish=button('Publicar em Diversos',()=>{
   const action=frame.contentDocument?.getElementById('publishEMC')
   if(!action||action.disabled){alert('Aguarde o carregamento do montador.');return}
   action.click()
  })
  publish.style='background:#c0f451;color:#122e23;font:bold clamp(12px,3.4vw,15px) system-ui;padding:8px 12px;border-radius:8px'
  bar.append(publish)
 }
 d.append(bar,frame)`)
new vm.Script(panel.split('<script>')[1].split('</script>')[0])
api=api.slice(0,start)+JSON.stringify(panel)+api.slice(end)
new vm.Script(api)
fs.writeFileSync(path,html)
fs.writeFileSync(server,api)
PUBLISH
 for f in server.cjs diversos.cjs personalizados.cjs public/personalizados.js; do node --check "$f"; done
)
if [[ -f montador-emc.html ]] && [[ "$(sha256sum montador-emc.html | cut -d' ' -f1)" == 6553aae9257faf5423f2b7a1a12462703454d1bfd9e5b82876edb66ae937fd56 ]]; then
 mkdir -p "$work/prev/public"
 cp public/conta.html public/index.html "$work/prev/public/"
 cp montador-emc.html "$work/prev/"
 (cd "$work/prev" && node "$work/admin.cjs")
fi
for f in montador-emc.html personalizados.cjs public/personalizados.js visualizador-emc.html; do
 if [[ -f "$f" ]] && ! cmp -s "$f" "$base/stage/$f"; then
  if [[ "$f" == visualizador-emc.html || "$f" == montador-emc.html ]] && cmp -s "$f" "$work/prev/$f"; then continue; fi
  case "$(sha256sum "$f" | cut -d' ' -f1)" in
   d41ee9b9d0a837223c3165709eb8955ef403b891b802c356891c947b20a4ce1a|70a001664060d878a83f2ebd729022f6f4cf7fed1699b99db553a7ed51d584bc|a2f9482ed4049bb0f8e74f61eff6b80835d7459f362f43eb28ac256b37acd3c4|41ea5fe9fde233960e27f3e8989a49c5a2f1fd054a08cfbf1b5d0e61c3147257|fafc6dbd441a5205e545759c5e64edade248dba61eb72b0ccc137bba4bdec520) ;;
   *) echo "Arquivo modificado localmente: $f"; exit 1;;
  esac
 fi
done
health(){
 local pid
 pid=$(systemctl show "$service" -p MainPID --value)
 [[ "$pid" -gt 0 ]] || return 1
 local port
 port=$(tr '\0' '\n' < "/proc/$pid/environ" | sed -n 's/^PORT=//p')
 curl -fsS --max-time 3 "http://127.0.0.1:${port:-8080}/health" 2>/dev/null | grep -q '"ok":true'
}
health || { echo 'Não foi possível verificar a saúde inicial. Nada alterado.'; exit 1; }
rollback(){
 trap - ERR
 echo "Restaurando versão anterior"
 for f in "${original[@]}"; do cp -p "$base/$f" "$f"; done
 for f in "${new[@]}"; do rm -f -- "$f"; done
 sudo -n systemctl restart "$service"
 exit 1
}
trap rollback ERR
for f in "${new[@]}" "${original[@]}"; do cp -p "$base/stage/$f" "$f"; done
sudo -n systemctl restart "$service"
for i in {1..15}; do
 sleep 1
 if systemctl is-active --quiet "$service" && health; then
  trap - ERR
  echo 'Montador instalado. Catálogo EMC ativo e /health OK.'
  exit 0
 fi
done
rollback
