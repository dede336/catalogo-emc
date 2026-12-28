const fs=require('node:fs')
const file='public/conta.html'
const current=fs.readFileSync(file,'utf8')
if(!current.includes('id="sessionActions"')||!current.includes('id="emcMontadorLink"'))throw Error('Confira a versão do painel e do montador.')
const icons={
 '#salesLink':`<path fill="#5edbba" d="M7 11h26l-3 14H10z"/><path stroke="#edfaff" d="M3 6h3l5 20h19"/><path stroke="#16374a" d="M15 18h10m-5-5v10"/><g fill="#ffce69"><circle cx="14" cy="32" r="3"/><circle cx="28" cy="32" r="3"/></g>`,
 '#inventoryLink':`<path fill="#ffc15c" d="M3 10 18 2l15 8-15 8z"/><path fill="#eda249" d="M3 12l14 8v15L3 27z"/><path fill="#c77638" d="M19 20l14-8v15l-14 8z"/><path fill="#fff1c4" d="M9 7l4-2 15 8v8l-4 2v-8z"/><path stroke="#fff6d9" d="M7 24l5 3"/>`,
 '#emcMontadorLink':`<path stroke="#7ae0c8" d="M2 33h32"/><path stroke="#f8ca76" d="M6 14v17m12-17v17M6 18h12M6 23h8M6 28h8"/><path fill="#ff7969" d="M1 13 12 2l11 11z"/><path fill="#64ceff" d="M18 16h4c6 0 4 11 12 11v4c-11 0-10-11-14-11h-2z"/><circle cx="12" cy="9" r="2" fill="#fff1cd"/>`,
 '#colorHistoryLink':`<path stroke="#c9b5ff" d="M4 12A15 15 0 1 1 5 27M3 5v8h8"/><path fill="#d1c1ff" d="m10 15 9-5 9 5-9 5z"/><path fill="#a788ef" d="m10 17 8 5v9l-8-5z"/><path fill="#81caf9" d="m20 22 8-5v9l-8 5z"/>`,
 '[href$="cadastro=materia-prima"]':`<path d="M5 26V10l10-5 10 5-10 5-10-5m10 5v15L5 26m20-16v7M22 25h12m-6-6v12"/>`,
 '[href$="cadastro=semiacabado"]':`<path d="m3 10 13-6 13 6-13 6zM3 17l13 6 5-2M3 24l13 6 4-2m3-2h11m-5-6v12"/>`,
 '#logout':`<path d="M17 5H5v26h12M13 18h19m-8-8 8 8-8 8"/>`,
 '#refresh':`<path d="M5 15a13 13 0 0 1 24-4l2 4m0-10v10H21M31 21a13 13 0 0 1-24 4l-2-4m0 10V21h10"/>`,
 '#generateInvite,.emcGenerate':`<circle cx="11" cy="13" r="8"/><path d="m17 19 14 14m-7-7 5-5m-1 9 5-5"/>`,
 '#copyInvite,.emcCopy':`<rect x="12" y="12" width="19" height="20" rx="3"/><path d="M7 24H4V4h19v3"/>`,
 '.emcSave':`<path d="M5 4h21l5 5v23H5zM11 4v10h13V4M11 31V21h14v10"/>`
}
let css='/* EMC atalhos */\n'
for(const [selector,body] of Object.entries(icons)){
 const big=selector.endsWith('Link')
 const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36" stroke="'+(big?'none':'#163747')+'" stroke-width="'+(big?2.4:3)+'" stroke-linejoin="round" stroke-linecap="round" fill="none">'+body+'</svg>'
 const uri=Buffer.from(svg).toString('base64')
 const targets=selector.split(',').map(s=>'main[data-role="admin"] '+s)
 css+=targets.join(',')+'{display:inline-flex;align-items:center;justify-content:center;gap:.45rem;min-width:0;overflow-wrap:anywhere}\n'
 css+=targets.map(s=>s+'::before').join(',')+'{content:"";flex:none;width:'+(big?'2rem':'1.18rem')+';aspect-ratio:1;background:center/contain no-repeat url(data:image/svg+xml;base64,'+uri+')}\n'
}
css+='@media(max-width:31rem){main[data-role="admin"] .quick-links a.button{flex-direction:column;gap:.3rem;padding:.55rem .25rem}main[data-role="admin"] .quick-links a.button::before{width:1.65rem}}\n/* fim EMC atalhos */\n'
let next=current.replace(/\/\* EMC atalhos \*\/[\s\S]*?\/\* fim EMC atalhos \*\/\n/,'').replace('</style>',()=>css+'</style>')
for(const [from,to] of [["save.className = 'secondary';","save.className = 'secondary emcSave';"],["copy.className = 'secondary';","copy.className = 'secondary emcCopy';"],["generate.textContent = 'Gerar código';","generate.classList.add('emcGenerate'); generate.textContent = 'Gerar código';"]]){
 if(!next.includes(to))next=next.replaceAll(from,to)
}
if(!next.includes('/* fim EMC atalhos */'))throw Error('CSS não localizado')
if(next===current){console.log('Ícones já instalados.');process.exit(0)}
const backup=require('path').join(require('os').homedir(),'conta-emc-'+Date.now()+'.bak')
fs.copyFileSync(file,backup,fs.constants.COPYFILE_EXCL)
const tmp=file+'.'+process.pid+'.tmp'
fs.writeFileSync(tmp,next,{flag:'wx',mode:0o644})
fs.renameSync(tmp,file)
console.log('Ícones instalados. Backup em '+backup)
