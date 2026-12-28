'use strict';
// 位元組和文字互轉、算雜湊值。背景程式、擴充功能自己的畫面都用這份。
(() => {
  const PK = (globalThis.PK ??= {});
  if (PK.bytes) return;

  function bytesToB64(bytes) {
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  }

  function b64ToBytes(b64) {
    const s = atob(b64);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  // WebAuthn 用的是 base64url（+ 換 -、/ 換 _、不補 =）
  function bytesToB64url(bytes) {
    return bytesToB64(new Uint8Array(bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function b64urlToBytes(s) {
    s = String(s || '').replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    return b64ToBytes(s);
  }

  // algorithm 是 SHA-1、SHA-256，回傳小寫的 16 進位
  async function hashHex(algorithm, text) {
    const buf = await crypto.subtle.digest(algorithm, new TextEncoder().encode(String(text)));
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  PK.bytes = { b64ToBytes, b64urlToBytes, bytesToB64, bytesToB64url, hashHex };
})();
