'use strict';
const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const { pathToFileURL } = require('url');
const { getProxyDispatcher } = require('./proxy-dispatcher.cjs');

const API = 'https://open-api.tiktokglobalshop.com';
const AUTH = 'https://auth.tiktok-shops.com/api/v2/token/get';
const REFRESH = 'https://auth.tiktok-shops.com/api/v2/token/refresh';
const LIMIT_BYTES = 100 * 1024 * 1024;
const VERSIONS = { showcase: '202405', upload: '202505', precheck: '202511', publish: '202607', status: '202509' };

class TikTokShopClient {
  constructor({ appKey, appSecret, accessToken }) { this.appKey = appKey; this.appSecret = appSecret; this.accessToken = accessToken; }
  sign(pathname, query, body = '', multipart = false) {
    const params = { ...query, app_key: this.appKey, timestamp: String(Math.floor(Date.now() / 1000)) };
    const canonicalQuery = Object.keys(params).filter(k => k !== 'sign' && k !== 'access_token').sort().map(k => `${k}${params[k]}`).join('');
    const plaintext = `${this.appSecret}${pathname}${canonicalQuery}${multipart ? '' : body}${this.appSecret}`;
    params.sign = crypto.createHmac('sha256', this.appSecret).update(plaintext).digest('hex');
    return params;
  }
  async request(method, pathname, { query = {}, body, token = this.accessToken, multipart = false } = {}) {
    const bodyText = body === undefined ? '' : JSON.stringify(body);
    const params = this.sign(pathname, query, bodyText, multipart);
    const url = `${API}${pathname}?${new URLSearchParams(params)}`;
    const headers = { 'x-tts-access-token': token };
    if (multipart) headers['content-type'] = 'multipart/form-data';
    else if (body !== undefined) headers['content-type'] = 'application/json';
    const response = await fetch(url, { method, headers, body: multipart ? body : (body === undefined ? undefined : bodyText), signal: AbortSignal.timeout(120000), dispatcher: getProxyDispatcher() });
    const text = await response.text();
    let data;
    try { data = JSON.parse(text); } catch { throw new Error(`TikTok Shop returned non-JSON HTTP ${response.status}`); }
    if (!response.ok || Number(data.code) !== 0) {
      const error = new Error(`${data.message || response.statusText || 'TikTok Shop API error'} (code ${data.code ?? response.status})`);
      error.code = data.code; error.requestId = data.request_id; throw error;
    }
    return data.data || {};
  }
  async listShowcaseProducts() {
    const all = [];
    let pageToken = '';
    for (let page = 0; page < 100; page += 1) {
      const query = { origin: 'SHOWCASE', page_size: '20' };
      if (pageToken) query.page_token = pageToken;
      const result = await this.request('GET', `/affiliate_creator/${VERSIONS.showcase}/showcases/products`, { query });
      const products = Array.isArray(result.products) ? result.products : [];
      all.push(...products.filter(product => (product.inventory_status || 'IN_STOCK') === 'IN_STOCK' && (product.review_status || 'APPROVED') === 'APPROVED' && product.is_hidden !== true && (product.added_status || 'ADDED') === 'ADDED'));
      pageToken = String(result.next_page_token || '');
      if (!pageToken || products.length === 0) break;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    return all;
  }
  async uploadVideo(filePath) {
    const stat = await fs.stat(filePath);
    if (!stat.isFile() || stat.size <= 0 || stat.size > LIMIT_BYTES) throw new Error('Video must be a non-empty file no larger than 100 MB.');
    const bytes = await fs.readFile(filePath);
    const form = new FormData();
    const ext = path.extname(filePath).toLowerCase();
    const mediaType = ext === '.mov' ? 'video/quicktime' : ext === '.webm' ? 'video/webm' : 'video/mp4';
    form.append('data', new Blob([bytes], { type: mediaType }), path.basename(filePath));
    const pathname = `/affiliate_creator/${VERSIONS.upload}/videos/video_files`;
    const params = this.sign(pathname, {}, '', true);
    const response = await fetch(`${API}${pathname}?${new URLSearchParams(params)}`, {
      method: 'POST', headers: { 'x-tts-access-token': this.accessToken }, body: form, signal: AbortSignal.timeout(120000), dispatcher: getProxyDispatcher()
    });
    const data = await response.json();
    if (!response.ok || Number(data.code) !== 0) throw new Error(`${data.message || 'Video upload failed'} (code ${data.code ?? response.status})`);
    const fileId = data.data?.video_file?.id;
    if (!fileId) throw new Error('Upload response did not include video_file.id.');
    return fileId;
  }
  async createPrecheck(fileId, productId, anchorTitle) {
    return this.request('POST', `/affiliate_creator/${VERSIONS.precheck}/videos/precheck_task`, {
      body: { video_info: { file_id: fileId }, product_link_info: { product_id: productId, title: anchorTitle } }
    });
  }
  async getPrecheck(taskId) {
    return this.request('GET', `/affiliate_creator/${VERSIONS.precheck}/videos/precheck_tasks/${encodeURIComponent(taskId)}`);
  }
  async publish(fileId, caption, productId, anchorTitle, aiGenerated) {
    return this.request('POST', `/affiliate_creator/${VERSIONS.publish}/videos`, {
      body: { video_info: { file_id: fileId, title: caption.slice(0, 4000), is_ai_generated: Boolean(aiGenerated) }, product_link_info: { product_id: productId, title: anchorTitle.slice(0, 29) } }
    });
  }
  async getVideoStatus(videoId) {
    return this.request('GET', `/affiliate_creator/${VERSIONS.status}/videos/${encodeURIComponent(videoId)}/status`);
  }
  static async exchangeCode(appKey, appSecret, code) {
    const url = new URL(AUTH);
    for (const [key, value] of Object.entries({ app_key: appKey, app_secret: appSecret, auth_code: code, grant_type: 'authorized_code' })) url.searchParams.set(key, value);
    const response = await fetch(url, { signal: AbortSignal.timeout(30000), dispatcher: getProxyDispatcher() });
    const data = await response.json();
    if (!response.ok || Number(data.code) !== 0) throw new Error(`${data.message || 'Creator authorization failed'} (code ${data.code ?? response.status})`);
    const token = data.data || {};
    if (Number(token.user_type) !== 1) throw new Error('This authorization is not a creator account (user_type must be 1).');
    return token;
  }
  static async refreshToken(appKey, appSecret, refreshToken) {
    const url = new URL(REFRESH);
    for (const [key, value] of Object.entries({ app_key: appKey, app_secret: appSecret, refresh_token: refreshToken, grant_type: 'refresh_token' })) url.searchParams.set(key, value);
    const response = await fetch(url, { signal: AbortSignal.timeout(30000), dispatcher: getProxyDispatcher() });
    const data = await response.json();
    if (!response.ok || Number(data.code) !== 0) throw new Error(`${data.message || 'Token refresh failed'} (code ${data.code ?? response.status})`);
    const token = data.data || {};
    if (Number(token.user_type) !== 1) throw new Error('Refreshed authorization is not a creator identity.');
    return token;
  }
}
module.exports = { TikTokShopClient, VERSIONS, LIMIT_BYTES };
