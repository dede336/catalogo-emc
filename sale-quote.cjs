'use strict';

const money = new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
const dates = new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeZone:'America/Sao_Paulo'});
const entities = {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
const escape = value => String(value ?? '').replace(/[&<>"']/g,char=>entities[char]);

function quotePage(sale) {
  const rows = sale.items.map(item=>'<tr><td>'+escape(item.name)+'</td><td>'+escape(item.quantity)+'</td><td>'+
    escape(money.format(item.priceCents/100))+'</td><td>'+escape(money.format(item.totalCents/100))+'</td></tr>').join('');
  const address = sale.client?.installationAddress
    ? '<p><strong>Local de instalação:</strong> '+escape(sale.client.installationAddress)+'</p>' : '';
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Orçamento EMC #${escape(sale.number)}</title>
<style>
:root{font:16px system-ui,sans-serif;color:#152833;background:#fff}
body{margin:0}main{max-width:54rem;margin:0 auto;padding:clamp(1rem,4vw,2rem)}
header,.actions{display:flex;align-items:center;justify-content:space-between;gap:1rem;flex-wrap:wrap}
header{border-bottom:2px solid #246b74;padding:.6rem 0}header img{width:9rem;max-width:40vw;height:auto}
h1{margin:1rem 0}.table{overflow-x:auto}table{width:100%;border-collapse:collapse}
th,td{text-align:right;padding:.6rem .45rem;border-bottom:1px solid #becbd2}th:first-child,td:first-child{text-align:left}
th{background:#e8f2f4}td:nth-child(n+2){white-space:nowrap}.total{text-align:right;font-size:1.25rem;font-weight:700}
button{border:0;border-radius:.4rem;padding:.65rem .85rem;background:#263c49;color:#fff;font:inherit;cursor:pointer}
a{color:#215a66}@media print{.actions{display:none}main{padding:0}tr{break-inside:avoid}}
</style></head><body><main>
<nav class="actions" aria-label="Ações do orçamento"><a href="/vendas?historico=orcamentos">← Voltar aos orçamentos</a><button type="button" onclick="window.print()">Imprimir ou salvar PDF</button></nav>
<header><h1>Orçamento #${escape(sale.number)}</h1><img src="/assets/f1ac55cd8529aafd7b72d878.png" alt="EMC Playgrounds"></header>
<p><strong>Cliente:</strong> ${escape(sale.customer)}</p>
<p><strong>Data:</strong> ${escape(dates.format(new Date(sale.createdAt)))}</p>
${address}
<div class="table"><table><thead><tr><th scope="col">Modelo</th><th scope="col">Qtd.</th><th scope="col">Valor unitário</th><th scope="col">Subtotal</th></tr></thead><tbody>${rows}</tbody></table></div>
<p class="total">Total ${escape(money.format(sale.totalCents/100))}</p>
</main></body></html>`;
}

module.exports={quotePage};
