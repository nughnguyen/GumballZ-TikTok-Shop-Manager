'use strict';
// Viết caption TikTok bằng AI: Gemini (key miễn phí từ Google AI Studio)
// hoặc bất kỳ API nào tương thích OpenAI (nhập key + base URL của họ).
// Module thuần (chỉ dùng fetch) để test được bằng node thuần.
function buildPrompt({ productName, videoName, style, hashtags }) {
  const styles = {
    review: 'giọng review/trải nghiệm thật, gần gũi',
    unbox: 'giọng mở hộp/khám phá sản phẩm, hào hứng',
    deal: 'giọng săn deal/giảm giá, tạo cảm giác gấp gáp nhưng không nói quá',
    story: 'giọng kể chuyện ngắn, tự nhiên'
  };
  const tone = styles[style] || styles.review;
  const lines = [
    'Viết 1 caption TikTok bằng tiếng Việt cho video bán hàng sau.',
    `Sản phẩm: ${productName || 'chưa rõ tên sản phẩm'}.`,
    videoName ? `Tên file video: ${videoName}.` : '',
    `Phong cách: ${tone}.`,
    'Yêu cầu: ngắn gọn (tối đa 3 câu + 1 dòng kêu gọi xem giỏ hàng), không dùng từ ngữ vi phạm chính sách TikTok Shop, không bịa giá hay công dụng không có trong tên sản phẩm.',
    hashtags ? `Gắn thêm các hashtag này ở cuối: ${hashtags}.` : 'Gắn thêm 3-5 hashtag phù hợp ở cuối.',
    'Chỉ trả về đúng caption, không giải thích thêm.'
  ];
  return lines.filter(Boolean).join('\n');
}
function buildGeminiRequest({ model, apiKey, prompt }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model || 'gemini-2.0-flash')}:generateContent?key=${encodeURIComponent(apiKey)}`;
  return { url, body: { contents: [{ parts: [{ text: prompt }] }] } };
}
function parseGeminiResponse(data) {
  const text = data?.candidates?.[0]?.content?.parts?.map(part => part.text || '').join('') || '';
  if (!text.trim()) throw new Error('AI không trả về caption. Thử lại hoặc đổi model.');
  return text.trim();
}
function buildOpenAIRequest({ model, baseUrl, apiKey, prompt }) {
  const base = String(baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  return {
    url: `${base}/chat/completions`,
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: { model: model || 'gpt-4o-mini', messages: [{ role: 'user', content: prompt }], temperature: 0.8 }
  };
}
function parseOpenAIResponse(data) {
  const text = data?.choices?.[0]?.message?.content || '';
  if (!text.trim()) throw new Error('AI không trả về caption. Thử lại hoặc đổi model.');
  return text.trim();
}
async function postJson(url, { headers = {}, body }) {
  const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(60000) });
  const text = await response.text();
  let data;
  try { data = JSON.parse(text); } catch { throw new Error(`AI trả về dữ liệu không hợp lệ (HTTP ${response.status}).`); }
  if (!response.ok) throw new Error(`${data?.error?.message || data?.message || 'AI request failed'} (HTTP ${response.status})`);
  return data;
}
async function generateCaption({ provider, model, baseUrl, apiKey, productName, videoName, style, hashtags }) {
  if (!apiKey) throw new Error('Chưa lưu API key AI. Nhập key ở tab ② Thêm video & Lịch đăng, mục Giỏ hàng & AI rồi bấm Lưu cấu hình AI.');
  const prompt = buildPrompt({ productName, videoName, style, hashtags });
  if (provider === 'openai') {
    const req = buildOpenAIRequest({ model, baseUrl, apiKey, prompt });
    const data = await postJson(req.url, { headers: req.headers, body: req.body });
    return parseOpenAIResponse(data);
  }
  const req = buildGeminiRequest({ model, apiKey, prompt });
  const data = await postJson(req.url, { body: req.body });
  return parseGeminiResponse(data);
}
module.exports = { buildPrompt, buildGeminiRequest, parseGeminiResponse, buildOpenAIRequest, parseOpenAIResponse, generateCaption };
