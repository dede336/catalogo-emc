'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {promisify} = require('node:util');
const {gunzipSync, gzipSync} = require('node:zlib');
const deriveKey = promisify(crypto.scrypt);

const route = '/space-jump/checklist';
const noStore = {'Cache-Control': 'no-store'};
const digest = value => crypto.createHash('sha256').update(value).digest();

const passwordFile = () => path.join(os.homedir(), '.config', 'catalogo-emc', 'space-checklist-password');

function readPassword() {
  if (process.env.SPACE_CHECKLIST_PASSWORD) return process.env.SPACE_CHECKLIST_PASSWORD;
  const file = passwordFile();
  try {
    return fs.readFileSync(file, 'utf8').replace(/\r?\n$/, '');
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Não foi possível ler a senha do checklist:', error.code);
    return '';
  }
}

function addAccountNavigation(data) {
  const html = gunzipSync(data).toString('utf8');
  const backLink = /<a\b((?:[^<>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/a\s*>/gi;
  const href = /\s+href\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i;
  const accountButton = '<a class="space-checklist-account" href="/conta">' +
    '<img data-account-icon src="/assets/nav-user-space.png" width="22" height="22" alt="">Minha conta</a>';
  const accountStyle = '<style>.space-checklist-account[href="/conta"]{box-sizing:border-box;display:inline-flex;' +
    'align-items:center;justify-content:center;gap:.5rem;min-height:44px;padding:.55rem .95rem;border:1px solid #173d72;' +
    'border-radius:.55rem;background:#173d72;color:#fff;font:700 1rem system-ui,sans-serif;text-decoration:none}' +
    '.space-checklist-account img{display:block;width:22px;height:22px;object-fit:contain;flex:none}' +
    '.space-checklist-account:hover{background:#23518e}.space-checklist-account:focus-visible{' +
    'outline:2px solid #173d72;outline-offset:3px}@media print{.space-checklist-account{display:none!important}}</style>' +
    '<script src="/account-icon.js" defer></script>';
  const replaced = html.replace(backLink,(link,attributes,content)=>{
    const label = content.replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/gi,' ');
    const target = attributes.match(href)?.[0];
    const existingAccountLink = target && /(?:["']|=)\/conta(?:["']|$)/i.test(target) && /minha\s+conta/i.test(label);
    if (!target || (!existingAccountLink && !/voltar\s+ao\s+space\s+power\s+jump/i.test(label))) return link;
    return accountButton;
  });
  const nav = '<nav aria-label="Conta" style="display:flex;justify-content:flex-end;padding:.65rem 1rem">' +
    accountButton + '</nav>';
  const body = /<body\b(?:[^<>"']|"[^"]*"|'[^']*')*>/i;
  const withNavigation = replaced!==html ? replaced : body.test(html)
    ? html.replace(body, tag=>tag+nav)
    : nav+html;
  return gzipSync(/<\/head>/i.test(withNavigation)
    ? withNavigation.replace(/<\/head>/i, tag=>accountStyle+tag)
    : accountStyle+withNavigation);
}

function createSpaceChecklistHandler({accountRole=()=>null}={}) {
  let sealed, checklist, passwordHash;
  let unlocking = false;
  try {
    sealed = fs.readFileSync(path.join(__dirname, 'private', 'space-checklist.html.gz.enc'));
    if (sealed.length <= 44) throw Error('Arquivo incompleto');
  } catch {
    sealed = undefined;
    console.error('Arquivo protegido do checklist da Space indisponível.');
  }

  function unlock(password, key) {
    try {
      const decoder = crypto.createDecipheriv('aes-256-gcm', key, sealed.subarray(16, 28));
      decoder.setAuthTag(sealed.subarray(28, 44));
      const data = Buffer.concat([decoder.update(sealed.subarray(44)), decoder.final()]);
      checklist = addAccountNavigation(data);
      passwordHash = digest(password);
    } finally {
      key.fill(0);
    }
  }

  const configured = readPassword();
  if (configured && sealed) {
    try {
      unlock(configured, crypto.scryptSync(configured, sealed.subarray(0, 16), 32));
    } catch {
      console.error('Senha local do checklist inválida. O acesso continua disponível pela tela de senha.');
    }
  }

  async function savePassword(password) {
    const file = passwordFile();
    const temp = file + '.' + crypto.randomBytes(8).toString('hex');
    try {
      await fs.promises.mkdir(path.dirname(file), {recursive: true, mode: 0o700});
      await fs.promises.writeFile(temp, password, {flag: 'wx', mode: 0o600});
      await fs.promises.rename(temp, file);
    } catch {
      await fs.promises.rm(temp, {force: true}).catch(() => {});
      console.warn('Não foi possível salvar a senha da Space para o próximo reinício.');
    }
  }

  function form(res, status, method) {
    const warning = status === 401 ? 'Senha incorreta.' : status === 429 ? 'Aguarde um instante e tente novamente.' : '';
    const error = warning ? '<p class="space-auth-error" role="alert">' + warning + '</p>' : '';
    res.writeHead(status, {...noStore, 'Content-Type': 'text/html; charset=utf-8'});
    if (method === 'HEAD') return res.end();
    res.end(`<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Checklist de estoque · Space Power Jump</title>
  <link rel="stylesheet" href="/entradas.css?v=space-2">
</head>
<body class="space-page">
  <header class="space-header"><a href="/conta">Minha conta</a></header>
  <main class="space-main">
    <form class="space-card space-auth" action="${route}" method="post">
      <img class="space-logo" src="/assets/space-power-jump-logo.png" width="351" height="169" alt="Space Power Jump">
      <p>Use a senha da equipe para inicializar o checklist de estoque.</p>
      <div class="space-password-field">
        <input type="password" id="space-password" name="password" autocomplete="current-password" aria-label="Senha" placeholder="Senha" required>
        <button type="button" id="space-show-password" aria-controls="space-password" hidden>Mostrar senha</button>
      </div>
      ${error}
      <button class="space-tool" type="submit">Entrar</button>
    </form>
  </main>
  <script>
    const passwordField = document.getElementById('space-password');
    const showPassword = document.getElementById('space-show-password');
    showPassword.hidden = false;
    showPassword.addEventListener('click', () => {
      const reveal = passwordField.type === 'password';
      passwordField.type = reveal ? 'text' : 'password';
      showPassword.textContent = reveal ? 'Ocultar senha' : 'Mostrar senha';
    });
  </script>
</body>
</html>`);
  }

  return async (req, res, pathname) => {
    if (pathname !== route) return false;
    const role = accountRole(req);
    if (!role && (req.method === 'GET' || req.method === 'HEAD')) {
      res.writeHead(303, {...noStore, Location:'/conta'}).end();
      return true;
    }
    if (role !== 'admin' && (role !== 'space' || req.method === 'POST')) {
      res.writeHead(403, {...noStore, 'Content-Type': 'text/plain; charset=utf-8'});
      res.end(req.method === 'HEAD' ? undefined : 'Esta conta não tem acesso ao checklist da Space.');
      return true;
    }
    if (!sealed) {
      res.writeHead(503, {...noStore, 'Content-Type': 'text/plain; charset=utf-8'});
      res.end('O acesso ao checklist ainda não está disponível.');
      return true;
    }

    if (req.method === 'POST') {
      if (req.headers.origin) {
        try {
          if (new URL(req.headers.origin).host !== req.headers.host) throw Error();
        } catch {
          res.writeHead(403, noStore).end();
          return true;
        }
      }
      let body = '';
      try {
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 4096) {
            res.writeHead(413, noStore).end();
            return true;
          }
        }
      } catch {
        if (!res.destroyed) res.writeHead(400, noStore).end();
        return true;
      }
      const provided = new URLSearchParams(body).get('password');
      if (provided && !checklist) {
        if (unlocking) {
          form(res, 429, req.method);
          return true;
        }
        unlocking = true;
        try {
          unlock(provided, await deriveKey(provided, sealed.subarray(0, 16), 32));
          await savePassword(provided);
        } catch {
          // Authentication of the encrypted file failed; the password will be rejected below.
        } finally {
          unlocking = false;
        }
      }
      if (!provided || !passwordHash || !crypto.timingSafeEqual(digest(provided), passwordHash)) {
        form(res, 401, req.method);
        return true;
      }
      res.writeHead(303, {...noStore, Location:route}).end();
    } else if (req.method === 'GET' || req.method === 'HEAD') {
      if (role==='space' && !checklist) {
        res.writeHead(503, {...noStore, 'Content-Type': 'text/plain; charset=utf-8'});
        res.end(req.method === 'HEAD' ? undefined : 'O administrador precisa inicializar o checklist da Space.');
      } else if (!checklist) {
        form(res, 200, req.method);
      } else {
        res.writeHead(200, {
          ...noStore,
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Encoding': 'gzip',
          'Content-Length': checklist.length
        }).end(req.method === 'HEAD' ? undefined : checklist);
      }
    } else {
      res.writeHead(405, {...noStore, Allow: 'GET, HEAD, POST'}).end();
    }
    return true;
  };
}

module.exports = {createSpaceChecklistHandler};
