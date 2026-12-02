'use strict';

const { ProxyAgent } = require('undici');

let currentUri = '';
let currentAgent = null;

function normalizeProxyUri(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  let url;
  try { url = new URL(text); }
  catch { throw new Error('Proxy URL không hợp lệ. Dùng dạng http://host:port hoặc https://host:port.'); }
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || !url.port) {
    throw new Error('Proxy chỉ hỗ trợ HTTP/HTTPS và phải có host cùng port, ví dụ http://user:pass@host:8080.');
  }
  if (url.pathname !== '/' || url.search || url.hash) throw new Error('Proxy URL không được chứa path, query hoặc fragment.');
  return url.toString();
}

function configureProxy(value) {
  const uri = normalizeProxyUri(value);
  if (uri === currentUri) return uri;
  const nextAgent = uri ? new ProxyAgent(uri) : null;
  const previousAgent = currentAgent;
  currentUri = uri;
  currentAgent = nextAgent;
  if (previousAgent) previousAgent.close().catch(() => {});
  return uri;
}

function getProxyDispatcher() { return currentAgent || undefined; }

module.exports = { normalizeProxyUri, configureProxy, getProxyDispatcher };
