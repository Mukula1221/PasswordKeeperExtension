'use strict';
// 網域和網址比對。背景程式和網頁裡的 content.js 共用。
(() => {
  const PK = (globalThis.PK ??= {});

  // 台灣常見的二級網域，像 xxx.com.tw 要把最後三段當成同一個主網域。
  const SECOND_LEVEL = new Set(['com', 'net', 'org', 'gov', 'edu', 'co', 'ac', 'ne', 'or', 'idv', 'game', 'ebiz', 'club', 'mil', 'biz', 'info']);

  const names = (text) => new Set(text.trim().split(/\s+/));

  // 這些網域底下，每個子網域是不同人的網站：a.github.io 和 b.github.io 不算同一個，x.a.github.io 和 a.github.io 算。
  // 完整的清單在 publicsuffix.org，有一萬多條，放進每個網頁太大，這裡只列常見的。
  const SHARED = names(`
    github.io gitlab.io bitbucket.io codeberg.page readthedocs.io neocities.org glitch.me stackblitz.io webcontainer.io csb.app
    pages.dev workers.dev r2.dev trycloudflare.com netlify.app vercel.app vercel.dev now.sh zeabur.app koyeb.app
    web.app firebaseapp.com appspot.com cloudfunctions.net translate.goog blogspot.com
    herokuapp.com onrender.com up.railway.app fly.dev deno.dev surge.sh ondigitalocean.app repl.co replit.app
    hf.space streamlit.app lovable.app bolt.host base44.app vusercontent.net manus.space gamma.site my.canva.site
    cloudfront.net amplifyapp.com cloudapp.net azure-api.net trafficmanager.net
    wixsite.com wixstudio.com webflow.io framer.app framer.website square.site carrd.co notion.site myshopify.com altervista.org hatenablog.com hateblo.jp
    synology.me myds.me diskstation.me i234.me dscloud.me dscloud.biz myqnapcloud.com myasustor.com asuscomm.com tplinkdns.com ts.net loca.lt
    duckdns.org no-ip.org no-ip.biz no-ip.info ddns.net dyndns.org hopto.org zapto.org sytes.net myftp.org mooo.com dynv6.net freeddns.org
    go.jp lg.jp ed.jp gr.jp ad.jp go.kr re.kr pe.kr es.kr ms.kr hs.kr sc.kr kg.kr go.th in.th mi.th
    me.uk ltd.uk plc.uk nhs.uk police.uk gouv.fr gv.at gob.mx gob.es gob.ar govt.nz school.nz id.au asn.au ind.in gen.in firm.in msk.ru spb.ru
  `);

  // 這些網域底下還隔著地區或服務，看不出從哪一層開始是不同人的，主機名稱完全一樣才算同一個網站
  const SHARED_DEEP = names(`
    amazonaws.com on.aws awsapprunner.com elasticbeanstalk.com
    azurewebsites.net azurestaticapps.net azurecontainer.io azurecontainerapps.io azureedge.net azurefd.net cloudapp.azure.com core.windows.net
    run.app hosted.app usercontent.goog googleusercontent.com digitaloceanspaces.com linodeobjects.com oraclecloudapps.com
    replit.dev ngrok.io ngrok.app ngrok-free.app ngrok.dev ngrok-free.dev devtunnels.ms sch.uk
  `);

  // 主網域一樣就當成同一個人的網站：兩段式登入的兩頁怎麼合併、iframe 能不能填、登出後哪些網站暫停自動點，都用這個。
  // 帳號和網站的比對不用它，一律要完整網域相同。
  function baseDomain(host) {
    host = (host || '').toLowerCase();
    // IP、IPv6、localhost 這類沒有子網域概念，只做完全相同的比對。
    if (/^[\d.]+$/.test(host) || host.includes(':') || !host.includes('.')) return host;
    const labels = host.split('.');
    if (labels.length <= 2) return host;
    for (let i = 1; i < labels.length; i++) {
      const parent = labels.slice(i).join('.');
      if (SHARED_DEEP.has(parent)) return host;
      if (SHARED.has(parent)) return labels.slice(i - 1).join('.');
    }
    const [second, last] = labels.slice(-2);
    const take = last.length === 2 && SECOND_LEVEL.has(second) ? 3 : 2;
    return labels.slice(-take).join('.');
  }

  function hostFromUrl(url) {
    try {
      const u = new URL(url);
      return u.protocol === 'http:' || u.protocol === 'https:' ? u.hostname.toLowerCase() : '';
    } catch {
      return '';
    }
  }

  function originFromUrl(url) {
    try {
      return new URL(url).origin;
    } catch {
      return '';
    }
  }

  // 網站名稱的樣子。content.js 拿 location.hostname 完全比對，寫成 *.example.com 這種永遠對不上
  const HOST_NAME = /^(\[[\da-f:.]+\]|[a-z\d_-]+(\.[a-z\d_-]+)*)$/;
  const isHostName = (host) => HOST_NAME.test(host);

  // 網頁是 http、帳號卻是在 https 網址存的：網頁沒加密，同一個網路上的人可以竄改網頁把密碼騙走，所以不自動填。
  // 帳號本來就存在 http 網址的不算，公司內部很多設備只有 http。
  function insecureFill(pageUrl, savedOrigin) {
    return /^http:/i.test(pageUrl || '') && /^https:/i.test(savedOrigin || '');
  }

  // * 代表任意字元，大小寫不分。
  // 不用正規表示式：好幾個 * 又對不上時，要試的組合多到網頁會卡住
  function globMatches(pattern, text) {
    const target = text.toLowerCase();
    const parts = pattern.toLowerCase().split('*');
    const first = parts.shift();
    if (!parts.length) return target === first;
    const last = parts.pop();
    const end = target.length - last.length;
    if (end < first.length || !target.startsWith(first) || !target.endsWith(last)) return false;
    let at = first.length;
    for (const part of parts) {
      const found = target.indexOf(part, at);
      if (found < 0 || found + part.length > end) return false;
      at = found + part.length;
    }
    return true;
  }

  // 規則的網址比對，* 代表任意字元。沒寫 ? 或 # 就只比路徑，因為查詢字串常常每次都不一樣（像 ?returnUrl=...）。
  function rulePathMatches(pattern, url) {
    let u;
    try {
      u = new URL(url);
    } catch {
      return false;
    }
    let target = u.pathname;
    if (pattern.includes('?')) target += u.search + u.hash;
    else if (pattern.includes('#')) target += u.hash.split('?')[0];
    return globMatches(pattern, target);
  }

  PK.domain = { baseDomain, hostFromUrl, insecureFill, isHostName, originFromUrl, rulePathMatches };
})();
