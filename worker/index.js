const FIREBASE_PROJECT = 'mickey-gemini-studio';
const ADMIN_EMAIL = 'michaelmagednew@gmail.com';
const GEMINI_TTS_MODEL = 'gemini-3.8-flash-tts';

export default {
  async fetch(request, env, executionCtx) {
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    try {
      const url = new URL(request.url);
      const queryAction = url.searchParams.get('action') || '';
      const isBinarySilenceRequest = request.method === 'POST' && queryAction === 'analyze_video_silence' && /^(?:video|audio)\//i.test(request.headers.get('Content-Type') || '');
      const body = request.method === 'POST' && !isBinarySilenceRequest ? await request.json().catch(() => ({})) : {};
      const action = queryAction || body.action || 'status';
      const headers = { ...cors, 'Cache-Control': 'no-store', 'Pragma': 'no-cache' };
      const context = { request, env, url, body, action, headers, executionCtx, rawVideoStream: isBinarySilenceRequest ? request.body : null };

      if (url.pathname === '/generate') {
        context.access = await enforceGenerationAccess(context);
        queueWorkerRequestTelemetry(context, 'images');
        return await generateFluxImage(context);
      }

      if (!['status', 'health', 'api_docs', 'client_error', 'admin_get_stats', 'admin_check_provider_quotas', 'admin_system_health', 'admin_get_audit_logs', 'admin_get_provider_keys'].includes(action)) {
        queueWorkerRequestTelemetry(context, mapActionToToolCategory(action));
      }

      if (['generate_image', 'generate_text', 'generate_motion_scene', 'motion_ai_generate', 'proofread_captions', 'enhance_prompt', 'refine_voiceover', 'generate_tts', 'transcribe_audio', 'analyze_video_silence', 'detect_viral_clips', 'generate_chapters', 'detect_censor_words', 'consume_generation'].includes(action)) {
        context.access = await enforceGenerationAccess(context);
      }
      if (['list_api_keys', 'revoke_api_key', 'get_gemini_keys', 'get_gemini_key'].includes(action)) context.account = await authenticate(context, true);

      switch (action) {
        case 'status':
        case 'health':
          return json({ success: true, status: 'online', health: 'healthy', server: 'Mickey Studio AI Gateway', version: '4.6.0', features: { raw_video_silence_upload: true, pcm_wav_silence_analysis: true, quota_telemetry: true }, endpoints: ['generate_tts', 'enhance_prompt', 'transcribe_audio', 'proofread_captions', 'analyze_video_silence', 'detect_viral_clips', 'generate_chapters', 'detect_censor_words', 'generate_image', 'refine_voiceover'] }, 200, headers);
        case 'client_error':
          return json({ success: true }, 200, headers);
        case 'get_gemini_keys': case 'get_gemini_key': return json(await getGeminiKeys(env), 200, headers);
        case 'generate_tts': return await generateTts(context);
        case 'generate_text': return await generateText(context);
        case 'save_gemini_key': return await saveUserGeminiKey(context);
        case 'generate_image': return await generateImage(context);
        case 'enhance_prompt': return await enhancePrompt(context);
        case 'refine_voiceover': return await refineVoiceover(context);
        case 'transcribe_audio': return await transcribeAudio(context);
        case 'proofread_captions': return await proofreadCaptions(context);
        case 'analyze_video_silence': return await analyzeVideoSilence(context);
        case 'detect_viral_clips': return await detectViralClips(context);
        case 'generate_chapters': return await generateChapters(context);
        case 'detect_censor_words': return await detectCensorWords(context);
        case 'generate_motion_scene':
        case 'motion_ai_generate':
          return await generateMotionSceneAI(context);
        case 'proxy_media': return await proxyMedia(context);
        case 'consume_generation': return json({ success: true, remaining: context.access.remaining, plan: context.access.account ? 'free' : 'guest', permit: context.access.permit || undefined }, 200, headers);
        case 'account_status': {
          const account = await authenticate(context, false);
          return json({ success: true, uid: account.uid, email: account.email, status: account.status, plan: 'free' }, 200, headers);
        }
        case 'pair_begin': return await pairBegin(context);
        case 'pair_complete': return await pairComplete(context);
        case 'pair_poll': return await pairPoll(context);
        case 'motion_scene_submit': return await submitMotionScene(context);
        case 'motion_scene_poll': return await pollMotionScene(context);
        case 'motion_scene_ack': return await acknowledgeMotionScene(context);
        case 'motion_audio_asset': return await motionAudioAsset(context);
        case 'admin_get_provider_keys': return await adminProviderKeys(context, false);
        case 'admin_save_provider_keys': return await adminProviderKeys(context, true);
        case 'admin_delete_gemini_key': return await deleteGeminiKey(context);
        case 'admin_test_gemini_key': return await testGeminiKey(context);
        case 'admin_system_health': return await adminSystemHealth(context);
        case 'admin_get_stats': return await adminGetStats(context);
        case 'admin_check_provider_quotas': return await adminCheckProviderQuotas(context);
        case 'admin_get_audit_logs': return await adminGetAuditLogs(context);
        case 'generate_api_key': return await generateApiKey(context);
        case 'list_api_keys': return await listApiKeys(context);
        case 'revoke_api_key': return await revokeApiKey(context);
        case 'api_docs': return json(apiDocs(context), 200, headers);
        default: return json({ success: false, error: `الإجراء غير مدعوم: ${action}` }, 404, headers);
      }
    } catch (error) {
      const headers = { ...cors, 'Cache-Control': 'no-store' };
      return json({ success: false, error: error?.publicMessage || 'حدث خطأ أثناء الاتصال بخدمة Mickey Studio.' }, error?.status || 500, headers);
    }
  }
};

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const configured = (env.ALLOWED_ORIGINS || 'https://mickey-studio-eta.vercel.app').split(',').map(s => s.trim()).filter(Boolean);
  const allowed = configured.includes(origin) || origin === 'https://mickey-studio-eta.vercel.app' || /^chrome-extension:\/\/[a-p]{32}$/.test(origin) || /^moz-extension:\/\//.test(origin) || /^uxp:\/\//i.test(origin) || origin === 'null';
  const allowOrigin = origin === 'null' ? '*' : (allowed ? origin : (origin ? '' : '*'));
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With, X-API-Key, X-Anonymous-ID, X-Generation-Permit',
    'Access-Control-Expose-Headers': 'X-TTS-Engine',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
}

function json(data, status, headers) {
  const h = new Headers(headers || {});
  h.set('Content-Type', 'application/json; charset=utf-8');
  return new Response(JSON.stringify(data), { status, headers: h });
}

async function generateFluxImage(ctx) {
  const { request, env, body } = ctx;
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt || prompt.length > 2048) {
    return json({ error: 'اكتب وصفًا للصورة لا يتجاوز 2048 حرفًا.' }, 400, ctx.headers);
  }

  const width = Number(body.width);
  const height = Number(body.height);
  const allowedSizes = new Set([720, 1024, 1280]);
  if (!allowedSizes.has(width) || !allowedSizes.has(height)) {
    return json({ error: 'الأبعاد المختارة غير مدعومة.' }, 400, ctx.headers);
  }
  if (!env.AI || typeof env.AI.run !== 'function') {
    return json({ error: 'ربط Workers AI غير موجود في النسخة المنشورة. أعد نشر العامل مع AI binding.' }, 503, ctx.headers);
  }

  try {
    const form = new FormData();
    form.append('prompt', prompt);
    form.append('width', String(width));
    form.append('height', String(height));
    const serializedForm = new Response(form);
    const result = await env.AI.run('@cf/black-forest-labs/flux-2-klein-4b', {
      multipart: {
        body: serializedForm.body,
        contentType: serializedForm.headers.get('content-type') || 'multipart/form-data'
      }
    });
    if (!result || typeof result.image !== 'string') {
      return json({ error: 'لم يُرجع نموذج FLUX صورة. أعد المحاولة.' }, 502, ctx.headers);
    }
    queueCloudflareAiTelemetry(ctx, { neurons: 180, model: '@cf/black-forest-labs/flux-2-klein-4b', ok: true });
    const binary = atob(result.image);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    const cors = corsHeaders(request, env);
    return new Response(bytes, {
      status: 200,
      headers: { ...cors, 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
    });
  } catch (error) {
    const message = String(error?.message || error || '');
    const isQuota = /quota|neuron|daily limit|exceed|3036/i.test(message);
    queueCloudflareAiTelemetry(ctx, { neurons: 0, model: '@cf/black-forest-labs/flux-2-klein-4b', ok: false, quotaExceeded: isQuota, error: message });
    console.error('[Workers AI FLUX] Inference failed:', message.slice(0, 500));
    return json({ error: isQuota
      ? 'تم استهلاك الحصة اليومية المجانية في Cloudflare Workers AI.'
      : `تعذر الاتصال بنموذج Cloudflare AI: ${message.slice(0, 220) || 'خطأ غير معروف'}`
    }, isQuota ? 429 : 502, ctx.headers);
  }
}

function fail(status, publicMessage) { const e = new Error(publicMessage); e.status = status; e.publicMessage = publicMessage; throw e; }
function nowIso() { return new Date().toISOString(); }
function envFirebaseKey(env) { return env.FIREBASE_WEB_API_KEY || ''; }

async function readJson(response) { return response.json().catch(() => ({})); }
async function firebaseLookup(token, env) {
  if (!token) fail(401, 'سجّل الدخول أولاً.');
  const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(envFirebaseKey(env))}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: token })
  });
  const data = await readJson(response);
  const user = data.users?.[0];
  if (!response.ok || !user?.localId) fail(401, 'جلسة تسجيل الدخول غير صالحة. سجّل الدخول من جديد.');
  if (user.disabled) fail(403, 'هذا الحساب موقوف من إدارة Mickey Studio.');
  return user;
}
async function isPartnerAdminEmail(email, token) {
  const lower = String(email || '').trim().toLowerCase();
  if (!lower) return false;
  try {
    const res = await fetch(`https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT}/databases/(default)/documents/admin_partners/${encodeURIComponent(lower)}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) return false;
    const data = await readJson(res);
    return data?.fields?.active?.booleanValue === true;
  } catch (_) {
    return false;
  }
}

async function authenticate(ctx, adminOnly = false) {
  const token = bearer(ctx.request) || String(ctx.body.idToken || '');
  const user = await firebaseLookup(token, ctx.env);
  const userEmail = String(user.email || '').trim().toLowerCase();
  const superAdminEmail = String(ctx.env.ADMIN_EMAIL || ADMIN_EMAIL).trim().toLowerCase();
  const isSuperAdmin = userEmail === superAdminEmail;
  const isPartner = !isSuperAdmin && await isPartnerAdminEmail(userEmail, token);
  const isAdmin = isSuperAdmin || isPartner;
  if (adminOnly && !isAdmin) fail(403, 'هذه العملية متاحة لمسؤول الموقع أو الشركاء المعتمدين فقط.');
  const doc = await fetch(`https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT}/databases/(default)/documents/users/${encodeURIComponent(user.localId)}`, { headers: { Authorization: `Bearer ${token}` } });
  const profile = await readJson(doc);
  if (!doc.ok) fail(403, 'تعذر التحقق من ملف الحساب. تأكد من نشر قواعد Firestore ثم أعد تسجيل الدخول.');
  const status = profile.fields?.status?.stringValue || 'active';
  if (status !== 'active') fail(403, 'هذا الحساب موقوف من إدارة Mickey Studio.');
  return {
    uid: user.localId, email: user.email || '', isSuperAdmin, isPartner, isAdmin, status, token,
    geminiApiKey: profile.fields?.geminiApiKey?.stringValue || '',
    geminiProviderKeysJson: profile.fields?.geminiProviderKeysJson?.stringValue || ''
  };
}
function bearer(request) { const value = request.headers.get('Authorization') || ''; return value.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || ''; }
function apiToken(ctx) { return bearer(ctx.request) || ctx.request.headers.get('X-API-Key') || ''; }

async function enforceGenerationAccess(ctx) {
  const action = ctx.action;
  const apiKey = apiToken(ctx);
  if (apiKey.startsWith('mk_')) {
    const keys = await ctx.env.MICKEY_STATE.get('api_keys', 'json') || [];
    if (keys.some(item => item.key === apiKey && item.status !== 'revoked')) return { account: { plan: 'api_developer' }, remaining: null };
    fail(403, 'مفتاح API غير صالح أو تم إلغاؤه.');
  }
  const token = bearer(ctx.request) || String(ctx.body.idToken || '');
  if (token) return { account: await authenticate(ctx), remaining: null };
  const anonymousId = ctx.request.headers.get('X-Anonymous-ID') || '';
  if (!/^[a-f0-9]{32,96}$/i.test(anonymousId)) fail(400, 'تعذر بدء جلسة الضيف. أعد تحميل الموقع وحاول مرة أخرى.');
  const ip = ctx.request.headers.get('CF-Connecting-IP') || '';
  const digest = await sha256(`${anonymousId}|${ip}`);
  const key = `guest:${digest}`;
  const state = await ctx.env.MICKEY_STATE.get(key, 'json') || { count: 0, permits: {} };
  const used = Number(state.count) || 0;
  const count = Math.min(20, Math.max(1, Number(ctx.body.count) || 1));
  const tool = ({ generate_image: 'image', generate_tts: 'voiceover', transcribe_audio: 'transcription', analyze_video_silence: 'transcription', enhance_prompt: 'prompt', refine_voiceover: 'voiceover' })[action] || ctx.body.tool || action;
  const permitHeader = ctx.request.headers.get('X-Generation-Permit') || '';
  const permitHash = permitHeader ? await sha256(permitHeader) : '';
  if (action !== 'consume_generation' && permitHash && state.permits?.[permitHash]?.tool === tool && state.permits[permitHash].expires > Date.now()) {
    delete state.permits[permitHash];
    await ctx.env.MICKEY_STATE.put(key, JSON.stringify(state), { expirationTtl: 86400 });
    return { account: null, remaining: Math.max(0, 5 - used) };
  }
  if (used + count > 5) fail(429, 'استخدمت محاولات الضيف الخمس. أنشئ حسابًا مجانيًا للمتابعة.');
  state.count = used + count;
  let permit;
  if (action === 'consume_generation') {
    permit = crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
    state.permits ||= {};
    state.permits[await sha256(permit)] = { tool, expires: Date.now() + 90000 };
  }
  await ctx.env.MICKEY_STATE.put(key, JSON.stringify(state), { expirationTtl: 86400 });
  return { account: null, remaining: Math.max(0, 5 - state.count), permit };
}
async function sha256(value) { const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)); return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, '0')).join(''); }

async function getGeminiKeys(env) {
  const pool = await env.MICKEY_STATE.get('gemini_pool', 'json') || [];
  const active = pool.filter(x => x.status === 'active' && x.key).map(x => x.key);
  if (env.GEMINI_API_KEY && !active.includes(env.GEMINI_API_KEY)) active.unshift(env.GEMINI_API_KEY);
  return {
    success: true, has_key: active.length > 0,
    configured: { gemini: active.length > 0, groq: Boolean(env.GROQ_API_KEY), huggingface: Boolean(env.HUGGINGFACE_TOKEN) },
    gemini_pool: pool.map(({ key, ...item }) => ({ ...item, masked_key: maskKey(key) })),
    available_models: [
      { id: 'gemini-3.8-flash-tts', name: 'Gemini Flash TTS', type: 'tts' },
      { id: 'gemini-3.8-flash-lite-tts', name: 'Gemini Flash-Lite TTS', type: 'tts' },
      { id: 'gemini-nano-banana-2.1', name: 'Google Nano Banana 2.1', type: 'image' }
    ]
  };
}
async function activeKeys(env) {
  const pool = await env.MICKEY_STATE.get('gemini_pool', 'json') || [];
  const values = pool.filter(x => x.status === 'active').map(x => x.key).filter(Boolean);
  if (env.GEMINI_API_KEY) values.unshift(env.GEMINI_API_KEY);
  return [...new Set(values)];
}
async function getUserGeminiKey(ctx) {
  return String(ctx.access?.account?.geminiApiKey || '');
}
async function keysForRequest(ctx) {
  const personalKey = await getUserGeminiKey(ctx);
  return [...new Set([personalKey, ...await activeKeys(ctx.env)].filter(Boolean))];
}
async function saveUserGeminiKey(ctx) {
  const account = await authenticate(ctx, false);
  const key = String(ctx.body.geminiKey ?? '').trim();
  if (key.length > 256 || (key && !/^[A-Za-z0-9_.-]{30,120}$/.test(key))) {
    return json({ success: false, error: 'صيغة مفتاح Gemini غير صالحة.' }, 400, ctx.headers);
  }
  await updateUserProfileField(account, ctx.env, 'geminiApiKey', key ? { stringValue: key } : null);
  return json({ success: true, message: key ? 'تم حفظ المفتاح بشكل خاص في Firestore.' : 'تم حذف المفتاح من Firestore.', masked_key: key ? maskKey(key) : null }, 200, ctx.headers);
}
async function updateUserProfileField(account, env, field, value) {
  const url = `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID || FIREBASE_PROJECT}/databases/(default)/documents/users/${encodeURIComponent(account.uid)}?updateMask.fieldPaths=${encodeURIComponent(field)}`;
  const fields = value === null ? {} : { [field]: value };
  const response = await fetch(url, {
    method: 'PATCH', headers: { Authorization: `Bearer ${account.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields })
  });
  if (!response.ok) fail(502, 'تعذر حفظ بيانات المفاتيح في Firestore. تحقق من صلاحية حسابك على ملف المستخدم.');
}
function maskKey(key = '') { return key.length > 10 ? `${key.slice(0, 6)}••••${key.slice(-4)}` : '••••••••'; }

async function generateTts(ctx) {
  const data = ctx.body;
  const text = String(data.text || ctx.url.searchParams.get('text') || '').trim();
  if (!text) return json({ success: false, error: 'النص فارغ' }, 400, ctx.headers);
  if (text.length > 8000) return json({ success: false, error: 'النص طويل جدًا. قسّمه إلى مقاطع أقصر.' }, 413, ctx.headers);
  const gender = String(data.gender || '').toLowerCase();
  const performance = String(data.performance || '').toLowerCase();
  const femaleNames = ['mariam', 'laila', 'sama', 'salma', 'farida'];
  const female = gender === 'female' || femaleNames.includes(performance);
  const voices = { yusuf: ['Charon', 'Kore'], malik: ['Puck', 'Aoede'], rami: ['Fenrir', 'Aoede'], saif: ['Fenrir', 'Kore'], zaid: ['Puck', 'Aoede'], neutral: ['Puck', 'Kore'], mariam: ['Puck', 'Kore'], laila: ['Puck', 'Aoede'], sama: ['Fenrir', 'Aoede'], salma: ['Fenrir', 'Kore'], farida: ['Charon', 'Kore'] };
  const voice = ['Puck', 'Charon', 'Kore', 'Fenrir', 'Aoede'].includes(data.voice) ? data.voice : (voices[performance]?.[female ? 1 : 0] || (female ? 'Kore' : 'Puck'));
  const dialects = { egyptian: 'Egyptian Arabic', saudi: 'Saudi Arabic', levantine: 'Levantine Arabic', iraqi: 'Iraqi Arabic', algerian: 'Algerian Arabic', moroccan: 'Moroccan Arabic', tunisian: 'Tunisian Arabic', gulf: 'Gulf Arabic', fusha: 'Modern Standard Arabic' };
  const dialect = dialects[String(data.dialect || '').toLowerCase()] || 'Egyptian Arabic';
  const style = String(data.style || `Speak in ${dialect}, with a ${female ? 'feminine' : 'masculine'} voice. Read the supplied Arabic text verbatim; do not translate it or say these directions aloud.`);
  const errors = [];
  const engine = data.engine === 'neural' ? 'neural' : 'gemini';
  if (engine === 'gemini') {
    for (const key of await keysForRequest(ctx)) {
      const result = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          model: GEMINI_TTS_MODEL,
          input: [{ type: 'user_input', content: [{ type: 'text', text, annotations: [{ type: 'speech_metadata', style }] }] }],
          response_format: { type: 'audio' },
          generation_config: { speech_config: [{ voice }] }
        })
      });
      const response = await readJson(result);
      const audio = response.output_audio?.data || (response.steps || [])
        .flatMap(step => step.content || [])
        .reverse()
        .find(item => item.type === 'audio' && item.data)?.data;
      if (result.ok && audio) return audioResponse(audio, response.output_audio?.mime_type || 'audio/wav', ctx.headers, 'Gemini 3.8 Flash TTS');
      errors.push(response.error?.message || `Gemini (${result.status})`);
    }
    return json({ success: false, error: errors[0] || 'لا يوجد مفتاح Gemini صالح. أضف مفتاح Gemini API ثم أعد المحاولة.' }, 502, ctx.headers);
  }
  // The free fallback is Google Translate TTS and does not support Gemini voice or gender selection.
  const fallbackUrl = `https://translate.google.com/translate_tts?ie=UTF-8&tl=ar&client=tw-ob&q=${encodeURIComponent(text.slice(0, 200))}`;
  const fallback = await fetch(fallbackUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } }).catch(() => null);
  if (fallback?.ok) {
    const bytes = await fallback.arrayBuffer();
    if (bytes.byteLength > 100) return new Response(bytes, { status: 200, headers: { ...ctx.headers, 'Content-Type': 'audio/mpeg', 'X-TTS-Engine': 'Google Translate TTS' } });
  }
  return json({ success: false, error: 'تعذر توليد الصوت عبر Google Translate TTS.' }, 502, ctx.headers);
}
function audioResponse(base64, mime, headers, engine) {
  const raw = Uint8Array.from(atob(base64.replace(/^data:[^,]+,/, '')), c => c.charCodeAt(0));
  const wav = raw.length >= 12 && String.fromCharCode(...raw.slice(0, 4)) === 'RIFF' && String.fromCharCode(...raw.slice(8, 12)) === 'WAVE';
  const mp3 = raw.length >= 3 && (String.fromCharCode(...raw.slice(0, 3)) === 'ID3' || (raw[0] === 0xff && (raw[1] & 0xe0) === 0xe0));
  let bytes = raw, type = mp3 ? 'audio/mpeg' : (wav ? 'audio/wav' : mime);
  if (!wav && !mp3 && /^audio\/(L16|pcm)/i.test(mime)) {
    const payload = raw.length % 2 ? raw.slice(0, -1) : raw;
    const head = new ArrayBuffer(44); const view = new DataView(head); const write = (offset, value) => [...value].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
    write(0, 'RIFF'); view.setUint32(4, payload.length + 36, true); write(8, 'WAVE'); write(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, 24000, true); view.setUint32(28, 48000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); write(36, 'data'); view.setUint32(40, payload.length, true);
    bytes = new Uint8Array(head.byteLength + payload.length); bytes.set(new Uint8Array(head)); bytes.set(payload, head.byteLength); type = 'audio/wav';
  }
  return new Response(bytes, { status: 200, headers: { ...headers, 'Content-Type': type, 'X-TTS-Engine': engine } });
}

async function generateImage(ctx) {
  const prompt = String(ctx.body.prompt || '').trim();
  if (!prompt) return json({ success: false, error: 'الوصف فارغ' }, 400, ctx.headers);
  const keys = await keysForRequest(ctx);
  if (!keys.length) return json({ success: false, error: 'محرك Nano Banana غير مهيأ: أضف مفتاح Gemini صالحًا من إعدادات المنصة.' }, 503, ctx.headers);
  const aspectRatio = {
    '1:1': 'ASPECT_RATIO_ONE_BY_ONE',
    '16:9': 'ASPECT_RATIO_SIXTEEN_BY_NINE',
    '9:16': 'ASPECT_RATIO_NINE_BY_SIXTEEN',
    '4:3': 'ASPECT_RATIO_FOUR_BY_THREE',
    '3:4': 'ASPECT_RATIO_THREE_BY_FOUR'
  }[ctx.body.aspectRatio] || 'ASPECT_RATIO_ONE_BY_ONE';
  const models = [
    { id: 'gemini-nano-banana-2.1', imageSize: 'IMAGE_SIZE_TWO_K' },
    { id: 'gemini-3.1-flash-image', imageSize: 'IMAGE_SIZE_TWO_K' },
    { id: 'gemini-2.5-flash-image', imageSize: '' },
  ];
  let lastError = '';
  let lastStatus = 502;
  for (const model of models) {
    for (const key of keys) {
      const response = await fetch(`https://generativelanguage.googleapis.com/v1/models/${model.id}:generateContent?key=${encodeURIComponent(key)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseModalities: ['TEXT', 'IMAGE'],
            responseFormat: { image: { aspectRatio, ...(model.imageSize ? { imageSize: model.imageSize } : {}) } }
          }
        })
      });
      const data = await readJson(response);
      const imagePart = data.candidates?.[0]?.content?.parts?.find(part => part.inlineData?.data && /^image\//i.test(part.inlineData.mimeType || ''));
      if (response.ok && imagePart) {
        const mimeType = imagePart.inlineData.mimeType || 'image/png';
        return json({ success: true, provider: model.id, mime_type: mimeType, image_base64: imagePart.inlineData.data, base64Data: imagePart.inlineData.data }, 200, ctx.headers);
      }
      lastStatus = response.status || 502;
      lastError = `${model.id}: ${data.error?.message || data.candidates?.[0]?.finishReason || `Google AI returned HTTP ${lastStatus}`}`;
    }
  }
  return json({ success: false, error: `تعذر التوليد عبر Nano Banana (${lastStatus}): ${String(lastError).slice(0, 240)}` }, 502, ctx.headers);
}

async function geminiText(ctx, prompt, maxOutputTokens = 2000) {
  for (const key of await keysForRequest(ctx)) {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${encodeURIComponent(key)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: 0.3, maxOutputTokens } })
    });
    const data = await readJson(response); const text = data.candidates?.[0]?.content?.parts?.map(x => x.text || '').join('').trim();
    if (response.ok && text) return text;
  }
  return '';
}
async function enhancePrompt(ctx) {
  const prompt = String(ctx.body.prompt || '').trim();
  if (!prompt) return json({ success: false, error: 'النص المطلوب تحسينه فارغ' }, 400, ctx.headers);
  const system = 'Translate the user prompt to English and rewrite it as a natural photorealistic real-life photograph description. Include natural lighting, realistic textures, lens optics, sharp focus, and 8k resolution. Avoid 3d render, cartoon, illustration, drawing, CGI, anime, and low quality. Output only the English prompt.';
  const enhanced = await geminiText(ctx, `${system}\n\nUser input: ${prompt}`, 350);
  return json({ success: true, provider: enhanced ? 'gemini-photorealistic' : 'studio-photorealistic', original: prompt, enhanced: enhanced || `${prompt}, photorealistic RAW photography, natural lighting, Sony Alpha A7R V, 85mm f/1.4 lens, authentic natural textures, sharp focus, 8k resolution` }, 200, ctx.headers);
}
async function refineVoiceover(ctx) {
  const text = String(ctx.body.text || '').trim(); const dialect = String(ctx.body.dialect || 'العربية').trim();
  if (!text) return json({ success: false, error: 'اكتب النص المراد تحسينه أولاً.' }, 400, ctx.headers);
  const refined = await geminiText(ctx, `حرر النص التالي ليصبح مناسباً للتعليق الصوتي باللهجة ${dialect}. حسّن علامات الترقيم والإيقاع وسهولة النطق، وحافظ على المعنى والأسماء والأرقام والحقائق دون إضافة معلومات. أعد النص المحسن فقط دون مقدمة أو شرح:\n\n${text}`, 2500);
  return refined ? json({ success: true, refined, text: refined }, 200, ctx.headers) : json({ success: false, error: 'تعذر تحسين النص عبر خدمة Mickey Studio. تحقق من إعداد Gemini في Cloudflare.' }, 502, ctx.headers);
}
async function generateText(ctx) {
  const prompt = String(ctx.body.prompt || '').trim();
  if (!prompt) return json({ success: false, error: 'النص المطلوب فارغ.' }, 400, ctx.headers);
  const text = await geminiText(ctx, prompt, 2000);
  return text ? json({ success: true, text, response: text }, 200, ctx.headers) : json({ success: false, error: 'تعذر إنشاء النص. تحقق من إعداد Gemini في Cloudflare.' }, 502, ctx.headers);
}
async function generateMotionSceneAI(ctx) {
  const rawIdea = String(ctx.body.prompt || ctx.body.idea || '').trim();
  if (!rawIdea) return json({ success: false, error: 'اكتب فكرة مشهد الموشن أولاً.' }, 400, ctx.headers);

  const aspect = String(ctx.body.aspectRatio || '16:9').trim();
  const isVert = aspect === '9:16';
  const isSq = aspect === '1:1';
  const width = isVert ? 1080 : 1920;
  const height = isVert ? 1920 : 1080;
  const sceneW = isSq ? 1080 : width;

  const finalPrompt = /version["']?\s*:\s*2/i.test(rawIdea) && /layers/i.test(rawIdea)
    ? rawIdea
    : `You are a Senior Motion Graphics Director. Output ONLY one valid JSON object matching Mickey Motion Engine v2 schema (no markdown fences). Canvas: ${sceneW}x${height}, fps: 30, duration: 5.0. Background MUST use a rich multi-stop gradient. Build 7-10 coordinated layers using Arabic RTL text (direction:"rtl", align:"center", font:"Readex Pro"|"Cairo"), glassmorphic card (stroke + shadow + radius), ambient blurred glow orbs (float/pulse), progressRing/counter when relevant, underline_draw/pop/slideUp/elastic entrances and scaleDown/slideDown exits.\n\nUser request:\n${rawIdea}`;

  for (const key of await keysForRequest(ctx)) {
    for (const model of ['gemini-2.0-flash', 'gemini-1.5-flash']) {
      try {
        const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: finalPrompt }] }],
            generationConfig: { temperature: 0.45, maxOutputTokens: 3500, responseMimeType: 'application/json' }
          })
        });
        const data = await readJson(response);
        const text = data.candidates?.[0]?.content?.parts?.map(x => x.text || '').join('').trim();
        if (response.ok && text) {
          let scene = null;
          try { scene = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, '').trim()); } catch (_) {}
          return json({ success: true, raw_reply: text, text, raw: text, scene, provider: model }, 200, ctx.headers);
        }
      } catch (_) {}
    }
  }
  return json({ success: false, error: 'تعذر توليد مشهد الموشن عبر الذكاء الاصطناعي حالياً.' }, 502, ctx.headers);
}
async function detectViralClips(ctx) {
  const transcript = String(ctx.body.transcript || ctx.body.text || '').trim();
  const durationPref = String(ctx.body.duration_pref || '60-90');
  if (!transcript) return json({ success: false, error: 'نص الفيديو أو التفريغ فارغ' }, 400, ctx.headers);
  const prompt = `أنت خبير مونتاج وتسويق فيديو محترف متخصص في استخراج المقاطع الأكثر انتشاراً وفيروسية (Viral Shorts & Reels). قم بتحليل نص الفيديو المرفق، وحدد أفضل المقاطع القصيرة الصالحة لتكون ريلز أو شورتس. أخرج كائن JSON فقط بدون markdown:\n{"clips":[{"title":"عنوان جذاب","hook":"الخطاف","startTime":12.0,"endTime":62.0,"duration":50.0,"viralityScore":95,"category":"تعليمي","reason":"سبب التقييم"}]}\n\nمدة المقطع المفضلة: ${durationPref} ثانية.\n\nنص وتفريغ الفيديو:\n${transcript}`;
  const rawText = await geminiText(ctx, prompt, 2000);
  let parsed;
  try { parsed = JSON.parse(String(rawText || '').replace(/^```(?:json)?\s*|\s*```$/g, '').trim()); }
  catch (_) { return json({ success: false, error: 'تعذر تحليل رد الذكاء الاصطناعي. أعد المحاولة.' }, 502, ctx.headers); }
  const clips = Array.isArray(parsed?.clips) ? parsed.clips.filter(c => Number.isFinite(Number(c.startTime)) && Number(c.endTime) > Number(c.startTime)) : [];
  if (!clips.length) return json({ success: false, error: 'لم يتمكن الذكاء الاصطناعي من استخراج مقاطع صالحة من هذا النص.' }, 502, ctx.headers);
  return json({ success: true, clips, count: clips.length }, 200, ctx.headers);
}
async function generateChapters(ctx) {
  const transcript = String(ctx.body.transcript || ctx.body.text || '').trim();
  if (!transcript) return json({ success: false, error: 'نص وتفريغ الفيديو فارغ' }, 400, ctx.headers);
  const prompt = `أنت خبير يوتيوب ومونتاج. قم بتقسيم نص الفيديو المرفق إلى فصول ومواضيع واضحة (YouTube Chapters). يجب أن يبدأ الفصل الأول عند 00:00 (المقدمة). أخرج كائن JSON فقط بدون markdown:\n{"chapters":[{"seconds":0,"timestamp":"00:00","title":"المقدمة"},{"seconds":45,"timestamp":"00:45","title":"عنوان الفصل"}],"formattedText":"00:00 المقدمة\\n00:45 عنوان الفصل"}\n\nنص وتفريغ الفيديو:\n${transcript}`;
  const rawText = await geminiText(ctx, prompt, 2000);
  let parsed;
  try { parsed = JSON.parse(String(rawText || '').replace(/^```(?:json)?\s*|\s*```$/g, '').trim()); }
  catch (_) { return json({ success: false, error: 'تعذر تحليل رد الذكاء الاصطناعي. أعد المحاولة.' }, 502, ctx.headers); }
  const chapters = Array.isArray(parsed?.chapters) ? parsed.chapters.filter(c => Number.isFinite(Number(c.seconds)) && String(c.title || '').trim()) : [];
  if (!chapters.length) return json({ success: false, error: 'لم يتمكن الذكاء الاصطناعي من استخراج فصول صالحة من هذا النص.' }, 502, ctx.headers);
  let formattedText = String(parsed.formattedText || '');
  if (!formattedText && chapters.length) {
    formattedText = chapters.map(c => `${c.timestamp || '00:00'} ${c.title || 'فصل'}`).join('\n');
  }
  return json({ success: true, chapters, formattedText, count: chapters.length }, 200, ctx.headers);
}
async function detectCensorWords(ctx) {
  const transcript = String(ctx.body.transcript || ctx.body.text || '').trim();
  const customWords = String(ctx.body.custom_words || ctx.body.words || '').trim();
  if (!transcript) return json({ success: false, error: 'نص وتفريغ الفيديو فارغ' }, 400, ctx.headers);
  const prompt = `أنت خبير في مراجعة المحتوى والرقابة الصوتية (Content Moderation & Censor Bleep). قم بفحص النص المرفق واكتشاف أي كلمات مسيئة، شتائم، ألفاظ نابية، أو الكلمات المخصصة التالية: (${customWords}). أخرج كائن JSON فقط بدون markdown:\n{"matches":[{"word":"الكلمة المحظورة","start":14.5,"end":15.2,"reason":"لفظ غير لائق"}]}\n\nنص وتفريغ الفيديو:\n${transcript}`;
  const rawText = await geminiText(ctx, prompt, 2000);
  let parsed;
  try { parsed = JSON.parse(String(rawText || '').replace(/^```(?:json)?\s*|\s*```$/g, '').trim()); }
  catch (_) { return json({ success: false, error: 'تعذر تحليل رد الذكاء الاصطناعي. أعد المحاولة.' }, 502, ctx.headers); }
  const matches = Array.isArray(parsed?.matches) ? parsed.matches.filter(m => Number.isFinite(Number(m.start)) && Number(m.end) > Number(m.start) && String(m.word || '').trim()) : [];
  return json({ success: true, matches, count: matches.length }, 200, ctx.headers);
}
function buildWhisperContext(rawLanguage, rawDialect, rawKeywords) {
  const langInput = String(rawLanguage || 'auto').trim().toLowerCase();
  const dialectInput = String(rawDialect || 'auto').trim();
  const dialectLower = dialectInput.toLowerCase();
  const keywords = String(rawKeywords || '').trim().slice(0, 240);

  let mode = 'auto';
  if (langInput === 'en' || langInput === 'english') mode = 'en';
  else if (langInput === 'ar' || langInput.startsWith('ar-') || langInput === 'arabic') mode = 'ar';
  else if (dialectLower.startsWith('ar-') && langInput !== 'auto') mode = 'ar';

  const effectiveDialect = dialectLower.startsWith('ar-')
    ? dialectInput
    : (langInput.startsWith('ar-') ? rawLanguage : 'auto');

  const dialectAnchors = {
    'ar-sa': 'السلام عليكم يا هلا والله، وش الأخبار، أبشر، تمام كذا، يعني إيش، الحين، ما شاء الله، يعطيك العافية.',
    'ar-kw': 'هلا والله، شلونك، شنو، چذي، وايد، صج، الحين، ماكو، زين، يعطيكم العافية.',
    'ar-ae': 'هلا والله، شلونكم، وش، وايد، تمام، الحين، أبشر، زين، ما شاء الله.',
    'ar-eg': 'إزيكم يا جماعة، النهارده، علشان، كده، دلوقتي، يعني، بصراحة، الموضوع سهل جداً.',
    'ar-lev': 'مرحبا كيفكم، شو الأخبار، هلق، كتير، منيح، بدنا، يعني، عنجد.',
    'ar-iq': 'هلا بيكم، شلونكم، شنو، هسه، كلش، زين، چا، ماكو شي.',
    'ar-mag': 'السلام عليكم، لاباس، بزاف، دابا، واش، مزيان، كيفاش.',
    'ar-msa': 'مرحباً بكم في هذا الفيديو، سنتحدث اليوم بوضوح ودقة عن أهم التفاصيل.'
  };

  let whisperLanguage = undefined;
  let initialPrompt = '';

  if (mode === 'en') {
    whisperLanguage = 'en';
    initialPrompt = 'Welcome to this video. Speak clearly in natural English with accurate spelling and punctuation.';
  } else if (mode === 'ar') {
    whisperLanguage = 'ar';
    initialPrompt = dialectAnchors[effectiveDialect.toLowerCase()] || 'السلام عليكم، مرحباً بكم في هذا الفيديو، الكلام باللغة العربية مع تعريب المصطلحات بوضوح.';
  } else {
    // Auto mode: omit language so Whisper handles English, Arabic, and Arabic+English code-switching naturally
    whisperLanguage = undefined;
    const anchor = dialectAnchors[effectiveDialect.toLowerCase()] || 'السلام عليكم، في هذا الفيديو سنتحدث بشكل طبيعي.';
    initialPrompt = `${anchor} YouTube, Adobe Premiere Pro, AI, Marketing, Subscribe, Video Editing.`;
  }

  if (keywords) {
    initialPrompt = `${initialPrompt} ${keywords}`.trim();
  }

  return { mode, effectiveDialect, whisperLanguage, initialPrompt: initialPrompt.slice(0, 600), keywords };
}

function base64ToUint8Array(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function normalizeWhisperWordsFromResult(res) {
  if (!res || typeof res !== 'object') return { words: [], segments: [] };
  const rawWords = Array.isArray(res.words) ? res.words : [];
  const rawSegments = Array.isArray(res.segments) ? res.segments : [];
  const words = [];

  if (rawWords.length) {
    for (const w of rawWords) {
      const text = String(w?.word ?? w?.text ?? '').trim();
      const start = Number(w?.start);
      const end = Number(w?.end);
      if (text && Number.isFinite(start)) {
        words.push({
          word: text,
          text,
          start: Number(start.toFixed(3)),
          end: Number((Number.isFinite(end) && end > start ? end : start + 0.2).toFixed(3)),
          confidence: Number.isFinite(Number(w?.confidence)) ? Number(w.confidence) : 0.94
        });
      }
    }
  } else if (rawSegments.length) {
    for (const seg of rawSegments) {
      if (Array.isArray(seg?.words) && seg.words.length) {
        for (const w of seg.words) {
          const text = String(w?.word ?? w?.text ?? '').trim();
          const start = Number(w?.start);
          const end = Number(w?.end);
          if (text && Number.isFinite(start)) {
            words.push({
              word: text,
              text,
              start: Number(start.toFixed(3)),
              end: Number((Number.isFinite(end) && end > start ? end : start + 0.2).toFixed(3)),
              confidence: 0.92
            });
          }
        }
      }
    }
  }

  return { words, segments: rawSegments };
}

async function transcribeAudio(ctx) {
  const audio = String(ctx.body.audio_base64 || '').replace(/^data:[^,]+,/, '');
  if (!audio) return json({ success: false, error: 'ملف الصوت غير موجود.' }, 400, ctx.headers);
  if (audio.length > 18_000_000) return json({ success: false, error: 'حجم ملف الصوت أكبر من الحد المسموح.' }, 413, ctx.headers);
  const mimeType = String(ctx.body.mime_type || 'audio/wav').split(';')[0];
  const startSeconds = Number(ctx.body.start_seconds);
  const endSeconds = Number(ctx.body.end_seconds);
  const forceCloudflare = String(ctx.body.force_provider || ctx.body.provider || '').toLowerCase() === 'cloudflare_whisper';
  const wctx = buildWhisperContext(ctx.body.language || ctx.body.dialect, ctx.body.dialect, ctx.body.keywords);

  // 1. Priority FREE Tier (if GROQ_API_KEY is configured): Groq whisper-large-v3-turbo (8h/day free + true word timestamps)
  if (!forceCloudflare && ctx.env.GROQ_API_KEY) {
    try {
      const bytes = base64ToUint8Array(audio);
      const ext = mimeType.includes('mp3') || mimeType.includes('mpeg') ? 'mp3' : (mimeType.includes('m4a') || mimeType.includes('mp4') ? 'm4a' : (mimeType.includes('ogg') ? 'ogg' : 'wav'));
      const form = new FormData();
      form.append('file', new Blob([bytes], { type: mimeType }), `audio.${ext}`);
      form.append('model', 'whisper-large-v3-turbo');
      form.append('response_format', 'verbose_json');
      form.append('timestamp_granularities[]', 'word');
      form.append('timestamp_granularities[]', 'segment');
      form.append('temperature', '0');
      if (wctx.whisperLanguage) form.append('language', wctx.whisperLanguage);
      if (wctx.initialPrompt) form.append('prompt', wctx.initialPrompt);

      const gRes = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ctx.env.GROQ_API_KEY}` },
        body: form
      });
      if (gRes.ok) {
        const gData = await readJson(gRes);
        const durSec = Number(gData?.duration) > 0
          ? Number(gData.duration)
          : Math.max(1, Math.round(bytes.length / (ext === 'wav' ? 32000 : 16000)));
        queueGroqTelemetry(ctx, gRes, { kind: 'whisper', model: 'whisper-large-v3-turbo', audioSeconds: durSec, ok: true });
        const transcript = String(gData?.text || '').trim();
        const { words, segments } = normalizeWhisperWordsFromResult(gData);
        if (transcript || words.length) {
          return json({
            success: true,
            data: {
              transcript,
              text: transcript,
              words,
              segments,
              language: gData?.language || wctx.whisperLanguage || 'auto',
              dialect: wctx.effectiveDialect,
              words_count: words.length || transcript.split(/\s+/).filter(Boolean).length
            },
            words,
            segments,
            provider: 'groq-whisper-large-v3-turbo'
          }, 200, ctx.headers);
        }
      } else {
        const gErrText = await gRes.text().catch(() => '');
        queueGroqTelemetry(ctx, gRes, { kind: 'whisper', model: 'whisper-large-v3-turbo', ok: false, error: gErrText });
      }
    } catch (err) {
      queueGroqTelemetry(ctx, null, { kind: 'whisper', model: 'whisper-large-v3-turbo', ok: false, error: err?.message || String(err) });
    }
  }

  // 2. Built-in 100% FREE Cloudflare Workers AI: @cf/openai/whisper-large-v3-turbo
  if (ctx.env.AI && typeof ctx.env.AI.run === 'function') {
    try {
      const cfPayload = {
        audio,
        task: 'transcribe',
        vad_filter: true
      };
      if (wctx.whisperLanguage) cfPayload.language = wctx.whisperLanguage;
      if (wctx.initialPrompt) cfPayload.initial_prompt = wctx.initialPrompt;

      const cfRes = await ctx.env.AI.run('@cf/openai/whisper-large-v3-turbo', cfPayload);
      const cfDurSec = Number(cfRes?.transcription_info?.duration) > 0 ? Number(cfRes.transcription_info.duration) : Math.max(10, Math.round((audio.length * 0.75) / 20000));
      queueCloudflareAiTelemetry(ctx, { neurons: Math.max(8, Math.round((cfDurSec / 60) * 46.63)), model: '@cf/openai/whisper-large-v3-turbo', ok: true });
      const transcript = String(cfRes?.text || '').trim();
      const { words, segments } = normalizeWhisperWordsFromResult(cfRes);
      if (transcript || words.length || segments.length) {
        return json({
          success: true,
          data: {
            transcript,
            text: transcript,
            words,
            segments,
            language: cfRes?.transcription_info?.language || wctx.whisperLanguage || 'auto',
            dialect: wctx.effectiveDialect,
            words_count: words.length || transcript.split(/\s+/).filter(Boolean).length
          },
          words,
          segments,
          provider: 'cloudflare-whisper-large-v3-turbo'
        }, 200, ctx.headers);
      }
    } catch (err) {
      const msg = String(err?.message || err || '');
      queueCloudflareAiTelemetry(ctx, { neurons: 0, model: '@cf/openai/whisper-large-v3-turbo', ok: false, quotaExceeded: /quota|neuron|daily limit|exceed|3036/i.test(msg), error: msg });
    }

    // Fallback to classic Cloudflare Whisper if large-v3-turbo fails
    try {
      const bytes = base64ToUint8Array(audio);
      const cfLegacy = await ctx.env.AI.run('@cf/openai/whisper', { audio: Array.from(bytes) });
      const cfDurSec = Math.max(10, Math.round(bytes.length / 20000));
      queueCloudflareAiTelemetry(ctx, { neurons: Math.max(6, Math.round((cfDurSec / 60) * 35)), model: '@cf/openai/whisper', ok: true });
      const transcript = String(cfLegacy?.text || '').trim();
      const { words, segments } = normalizeWhisperWordsFromResult(cfLegacy);
      if (transcript || words.length) {
        return json({
          success: true,
          data: {
            transcript,
            text: transcript,
            words,
            segments,
            language: wctx.whisperLanguage || 'auto',
            dialect: wctx.effectiveDialect,
            words_count: words.length || transcript.split(/\s+/).filter(Boolean).length
          },
          words,
          segments,
          provider: 'cloudflare-whisper'
        }, 200, ctx.headers);
      }
    } catch (_) {}
  }

  // 3. Final Fallback: Gemini (language-aware prompt, never forces Arabic for en/auto)
  const rangeInstruction = Number.isFinite(startSeconds) && startSeconds >= 0 && Number.isFinite(endSeconds) && endSeconds > startSeconds
    ? ` فرّغ الكلام الواقع فقط بين ${startSeconds.toFixed(2)} و${endSeconds.toFixed(2)} ثانية من بداية الملف، وتجاهل ما قبل هذا النطاق وما بعده. اجعل توقيتات SRT نسبية إلى بداية هذا النطاق.`
    : '';
  const langRule = wctx.mode === 'en'
    ? 'Transcribe the spoken English accurately in English with proper spelling and punctuation. Do NOT translate to Arabic.'
    : wctx.mode === 'ar'
      ? `فرّغ الكلام بدقة باللغة العربية (${wctx.effectiveDialect !== 'auto' ? wctx.effectiveDialect : 'بنفس اللهجة المسموعة'})، وإذا وردت كلمات إنجليزية فاكتبها معرّبة بحروف عربية طبيعية بدون حذفها.`
      : `فرّغ الكلام بدقة تماماً كما يُنطق: اكتب الكلام العربي بالعربية (${wctx.effectiveDialect !== 'auto' ? wctx.effectiveDialect : 'بنفس اللهجة المسموعة'}) واكتب الكلمات أو المصطلحات الإنجليزية بالإنجليزية بحروف لاتينية صحيحة دون تعريبها أو حذفها.`;
  const kwNote = wctx.keywords ? ` كلمات ومصطلحات مرجعية في الفيديو: ${wctx.keywords}.` : '';
  const prompt = `${langRule}${kwNote}${rangeInstruction} أخرج JSON صالحاً فقط بهذه الحقول: {"transcript":"النص الكامل","srt":"ترجمة SRT بتوقيتات تقديرية","dialect":"اللهجة المكتشفة","tone":"النبرة","summary":"ملخص قصير","key_points":[],"words_count":0,"estimated_speed":"معتدلة"}. لا تضف كلمات غير موجودة في التسجيل.`;

  for (const key of await keysForRequest(ctx)) {
    for (const model of ['gemini-2.0-flash', 'gemini-1.5-flash']) {
      try {
        const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contents: [{ role: 'user', parts: [{ inlineData: { mimeType, data: audio } }, { text: prompt }] }], generationConfig: { temperature: 0.2, responseMimeType: 'application/json', maxOutputTokens: 8192 } })
        });
        const data = await readJson(response); const text = data.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('').trim();
        if (response.ok && text) {
          let parsed; try { parsed = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { parsed = { transcript: text }; }
          const transcript = parsed.transcript || text;
          return json({ success: true, data: { transcript, text: transcript, srt: parsed.srt || '', dialect: parsed.dialect || wctx.effectiveDialect || '', tone: parsed.tone || '', summary: parsed.summary || transcript.slice(0, 180), key_points: parsed.key_points || [], words_count: parsed.words_count || transcript.trim().split(/\s+/).filter(Boolean).length, estimated_speed: parsed.estimated_speed || '' }, provider: model }, 200, ctx.headers);
        }
      } catch (_) {}
    }
  }
  return json({ success: false, error: 'تعذر تفريغ الصوت حالياً. حاول مجدداً بعد لحظات.' }, 502, ctx.headers);
}

async function proofreadCaptions(ctx) {
  const rawWords = Array.isArray(ctx.body.words) ? ctx.body.words : [];
  if (!rawWords.length) return json({ success: true, fixes: [], provider: 'none' }, 200, ctx.headers);
  const words = rawWords.slice(0, 220).map(w => String(typeof w === 'string' ? w : (w?.text ?? w?.word ?? '')).trim());
  const wctx = buildWhisperContext(ctx.body.language || 'auto', ctx.body.dialect || 'auto', ctx.body.keywords || '');

  const dialectNames = {
    'ar-sa': 'اللهجة السعودية (مثل: وش، الحين، أبشر، كذا، إيش، يعطيك العافية)',
    'ar-kw': 'اللهجة الكويتية (مثل: شلونك، شنو، چذي، وايد، صج، الحين، ماكو، زين)',
    'ar-ae': 'اللهجة الخليجية (مثل: شلونكم، وش، وايد، الحين، أبشر، زين)',
    'ar-eg': 'اللهجة المصرية (مثل: إزيكم، النهارده، علشان، كده، دلوقتي، بصراحة)',
    'ar-lev': 'اللهجة الشامية (مثل: شو، هلق، كتير، منيح، بدنا، عنجد)',
    'ar-iq': 'اللهجة العراقية (مثل: شلونكم، شنو، هسه، كلش، زين، ماكو)',
    'ar-mag': 'اللهجة المغاربية (مثل: لاباس، بزاف، دابا، واش، مزيان)',
    'ar-msa': 'العربية الفصحى السليمة'
  };
  const dialectDesc = dialectNames[wctx.effectiveDialect.toLowerCase()] || 'اللهجة العربية المسموعة دون تحويلها للفصحى';

  let modeInstructions = '';
  if (wctx.mode === 'en') {
    modeInstructions = 'Language mode: ENGLISH ONLY. Fix English ASR spelling/casing mistakes and convert any mis-transcribed Arabic tokens into their intended English words. Do NOT translate or invent words.';
  } else if (wctx.mode === 'ar') {
    modeInstructions = `Language mode: ARABIC ONLY (with Arabization of English words). Preserve ${dialectDesc}. Fix ASR spelling errors in dialect words. IMPORTANT: If any token is written in Latin/English script (e.g. Premiere, YouTube, AI, Marketing, Subscribe), DO NOT delete it — transliterate/arabize it into natural Arabic script (e.g. بريمير، يوتيوب، إيه آي، ماركتنج، سبسكرايب).`;
  } else {
    modeInstructions = `Language mode: AUTO (Smart Bilingual Arabic + English). Preserve ${dialectDesc}. Fix ASR spelling errors in Arabic dialect words. IMPORTANT: Keep English words, tech terms, and brand names in proper English Latin script (e.g. if Whisper wrongly arabized "بريمير" -> "Premiere", "يوتيوب" -> "YouTube", "سبسكرايب" -> "Subscribe", "كابشن" -> "Caption", restore the clean English word). Keep normal Arabic words in Arabic.`;
  }

  const kwHint = wctx.keywords ? `\nCustom keywords/names that must be spelled accurately: ${wctx.keywords}` : '';
  const indexedLines = words.map((w, i) => `${i}:${w}`).join('\n');
  const systemPrompt = `You are a precision subtitle proofreader. You receive indexed ASR tokens (index:word).
${modeInstructions}${kwHint}
STRICT RULES:
1. Return ONLY a valid JSON object: {"fixes":[{"i":0,"t":"corrected_word"}]}
2. Include ONLY indices that actually need a spelling, dialect, or script fix. If a word is already correct, omit it.
3. NEVER merge, split, reorder, or delete indices. Every fix must replace exactly one index "i" with a non-empty string "t".
4. Do NOT output markdown fences or any text outside the JSON.`;

  const parseFixes = (rawText) => {
    const clean = String(rawText || '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const jsonMatch = clean.match(/\{[\s\S]*\}/);
    const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : clean);
    const arr = Array.isArray(parsed?.fixes) ? parsed.fixes : [];
    return arr
      .filter(f => f && Number.isInteger(Number(f.i)) && Number(f.i) >= 0 && Number(f.i) < words.length && typeof f.t === 'string' && f.t.trim().length > 0 && f.t.trim().length <= 48)
      .map(f => ({ i: Number(f.i), t: f.t.trim() }));
  };

  // 1. 100% FREE Cloudflare Workers AI LLM
  if (ctx.env.AI && typeof ctx.env.AI.run === 'function') {
    for (const cfModel of ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-3.1-8b-instruct-fast']) {
      try {
        const aiRes = await ctx.env.AI.run(cfModel, {
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: indexedLines }
          ],
          temperature: 0.1,
          max_tokens: 1200
        });
        const out = typeof aiRes === 'string' ? aiRes : (aiRes?.response || aiRes?.choices?.[0]?.message?.content || '');
        if (out) {
          queueCloudflareAiTelemetry(ctx, { neurons: cfModel.includes('70b') ? 20 : 6, model: cfModel, ok: true });
          const fixes = parseFixes(out);
          return json({ success: true, fixes, provider: cfModel }, 200, ctx.headers);
        }
      } catch (err) {
        const msg = String(err?.message || err || '');
        queueCloudflareAiTelemetry(ctx, { neurons: 0, model: cfModel, ok: false, quotaExceeded: /quota|neuron|daily limit|exceed|3036/i.test(msg), error: msg });
      }
    }
  }

  // 2. FREE Groq LLM fallback (if GROQ_API_KEY is configured)
  if (ctx.env.GROQ_API_KEY) {
    try {
      const gRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ctx.env.GROQ_API_KEY}` },
        body: JSON.stringify({
          model: 'llama-3.1-8b-instant',
          temperature: 0.1,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: indexedLines }
          ]
        })
      });
      if (gRes.ok) {
        queueGroqTelemetry(ctx, gRes, { kind: 'chat', model: 'llama-3.1-8b-instant', ok: true });
        const gData = await readJson(gRes);
        const out = gData?.choices?.[0]?.message?.content || '';
        if (out) {
          const fixes = parseFixes(out);
          return json({ success: true, fixes, provider: 'groq-llama-3.1-8b-instant' }, 200, ctx.headers);
        }
      } else {
        const gErrText = await gRes.text().catch(() => '');
        queueGroqTelemetry(ctx, gRes, { kind: 'chat', model: 'llama-3.1-8b-instant', ok: false, error: gErrText });
      }
    } catch (_) {}
  }

  return json({ success: true, fixes: [], provider: 'passthrough' }, 200, ctx.headers);
}
async function analyzeVideoSilence(ctx) {
  const video = String(ctx.body.video_base64 || '').replace(/^data:[^,]+,/, '');
  const mimeType = String(ctx.rawVideoStream ? ctx.request.headers.get('Content-Type') : ctx.body.mime_type || '').split(';')[0].trim().toLowerCase();
  const videoSize = ctx.rawVideoStream ? Number(ctx.url.searchParams.get('size')) : Math.floor(video.length * 3 / 4);
  if (!ctx.rawVideoStream && !video) return json({ success: false, error: 'ملف الفيديو غير موجود.' }, 400, ctx.headers);
  if (ctx.rawVideoStream ? (!Number.isFinite(videoSize) || videoSize <= 0 || videoSize > 50 * 1024 * 1024) : video.length > 26_700_000) {
    return json({ success: false, error: 'حجم الفيديو أكبر من حد الإرسال الآمن (50 ميجابايت).' }, 413, ctx.headers);
  }
  if (!/^(?:video\/(?:mp4|quicktime|mov|webm|x-matroska|avi|mpeg|mpg|x-msvideo|x-ms-wmv|wmv|3gpp)|audio\/(?:wav|x-wav|wave|mpeg|mp3|mp4|m4a|aac|flac|ogg|webm))$/.test(mimeType)) {
    return json({ success: false, error: 'صيغة الملف غير مدعومة لتحليل الصمت.' }, 415, ctx.headers);
  }
  const start = Number(ctx.rawVideoStream ? ctx.url.searchParams.get('start_seconds') : ctx.body.start_seconds);
  const end = Number(ctx.rawVideoStream ? ctx.url.searchParams.get('end_seconds') : ctx.body.end_seconds);
  const threshold = Number(ctx.rawVideoStream ? ctx.url.searchParams.get('threshold_db') : ctx.body.threshold_db);
  const minimum = Number(ctx.rawVideoStream ? ctx.url.searchParams.get('minimum_seconds') : ctx.body.minimum_seconds);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end - start > 360) {
    return json({ success: false, error: 'نطاق الفيديو المحدد غير صالح أو أطول من 6 دقائق.' }, 400, ctx.headers);
  }
  const minDuration = Number.isFinite(minimum) ? Math.min(5, Math.max(0.2, minimum)) : 0.5;
  const thresholdDb = Number.isFinite(threshold) ? Math.min(-18, Math.max(-65, threshold)) : -38;
  const directVideoBytes = ctx.rawVideoStream ? new Uint8Array(await ctx.request.arrayBuffer()) : null;
  if (directVideoBytes && directVideoBytes.byteLength !== videoSize) return json({ success: false, error: 'حجم الفيديو المرسل لا يطابق الحجم المعلن.' }, 400, ctx.headers);
  if (directVideoBytes && /^audio\/(?:wav|x-wav|wave)$/i.test(mimeType)) {
    const measured = analyzePcmWavSilence(directVideoBytes, start, end, thresholdDb, minDuration);
    if (measured) return json({ success: true, data: measured, provider: 'Mickey Studio Cloud PCM Analyzer' }, 200, ctx.headers);
  }
  const prompt = `حلل المسار الصوتي داخل الفيديو المرفق فقط، ولا تحلل الصورة أو المحتوى البصري. ابحث عن فترات الصمت أو الانخفاض الواضح جدًا في الصوت، بحد تقريبي ${thresholdDb} dB ولمدة لا تقل عن ${minDuration} ثانية. افحص فقط المجال من ${start.toFixed(3)} إلى ${end.toFixed(3)} ثانية من بداية الملف. أرجع الأوقات بالثواني نسبة إلى بداية المجال المحدد (أي يبدأ المجال عند 0). لا تعتبر الوقفات التعبيرية القصيرة صمتًا، ولا تقطع الكلام الهادئ. أخرج JSON فقط بالشكل {"silences":[{"start_seconds":1.25,"end_seconds":2.10}]}. إذا لم توجد فترات مناسبة أرجع {"silences":[]}. لا تضف أي شرح.`;
  const apiKeys = await keysForRequest(ctx);
  for (const key of apiKeys) {
    let uploadedFile = null;
    if (ctx.rawVideoStream || video.length > 16_800_000) {
      try {
        uploadedFile = ctx.rawVideoStream
          ? await uploadGeminiVideoBytes(directVideoBytes, mimeType, key)
          : await uploadGeminiVideo(video, mimeType, key);
      } catch (error) {
        console.warn('[analyze_video_silence] Gemini Files upload failed:', error?.message || error);
        continue;
      }
    }
    for (const model of ['gemini-3.8-flash', 'gemini-3.6-flash']) {
      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [uploadedFile ? { fileData: { mimeType, fileUri: uploadedFile.uri } } : { inlineData: { mimeType, data: video } }, { text: prompt }] }],
          generationConfig: { temperature: 0, responseMimeType: 'application/json', maxOutputTokens: 3000 }
        })
      });
      const result = await readJson(response);
      const text = result.candidates?.[0]?.content?.parts?.map(part => part.text || '').join('').trim();
      if (!response.ok || !text) continue;
      let parsed;
      try { parsed = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { continue; }
      if (!Array.isArray(parsed.silences)) continue;
      const duration = end - start;
      const silences = parsed.silences.map(item => ({
        start_seconds: Math.max(0, Math.min(duration, Number(item.start_seconds))),
        end_seconds: Math.max(0, Math.min(duration, Number(item.end_seconds)))
      })).filter(item => Number.isFinite(item.start_seconds) && Number.isFinite(item.end_seconds)
        && item.end_seconds - item.start_seconds >= minDuration);
      if (uploadedFile) await deleteGeminiFile(uploadedFile.name, key);
      return json({ success: true, data: { silences }, provider: model }, 200, ctx.headers);
    }
    if (uploadedFile) await deleteGeminiFile(uploadedFile.name, key);
  }
  return json({ success: false, error: 'تعذر تحليل صوت الفيديو. تحقق من مفتاح Gemini أو جرّب مقطعًا أقصر.' }, 502, ctx.headers);
}
function analyzePcmWavSilence(bytes, startSeconds, endSeconds, thresholdDb, minimumSeconds) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const readTag = offset => String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
  if (bytes.byteLength < 44 || readTag(0) !== 'RIFF' || readTag(8) !== 'WAVE') return null;
  let format = 0, channels = 0, sampleRate = 0, blockAlign = 0, bitsPerSample = 0, dataOffset = -1, dataLength = 0;
  for (let offset = 12; offset + 8 <= bytes.byteLength;) {
    const tag = readTag(offset);
    const length = view.getUint32(offset + 4, true);
    const content = offset + 8;
    if (content + length > bytes.byteLength) return null;
    if (tag === 'fmt ' && length >= 16) {
      format = view.getUint16(content, true);
      channels = view.getUint16(content + 2, true);
      sampleRate = view.getUint32(content + 4, true);
      blockAlign = view.getUint16(content + 12, true);
      bitsPerSample = view.getUint16(content + 14, true);
    } else if (tag === 'data') {
      dataOffset = content;
      dataLength = length;
    }
    offset = content + length + (length & 1);
  }
  if (![1, 3].includes(format) || channels < 1 || channels > 8 || !sampleRate || !blockAlign || dataOffset < 0) return null;
  const bytesPerSample = bitsPerSample / 8;
  if ((format === 1 && ![8, 16, 24, 32].includes(bitsPerSample))
    || (format === 3 && ![32, 64].includes(bitsPerSample))
    || blockAlign < channels * bytesPerSample) return null;
  const totalFrames = Math.floor(dataLength / blockAlign);
  const firstFrame = Math.max(0, Math.min(totalFrames, Math.floor(startSeconds * sampleRate)));
  const lastFrame = Math.max(firstFrame, Math.min(totalFrames, Math.ceil(endSeconds * sampleRate)));
  if (lastFrame <= firstFrame) return { silences: [], waveform_db: [], waveform_rate: 50 };
  const rate = 50;
  const framesPerBin = Math.max(1, Math.round(sampleRate / rate));
  const bins = Math.ceil((lastFrame - firstFrame) / framesPerBin);
  const waveformDb = new Array(bins);
  const readSample = (offset) => {
    if (format === 3 && bitsPerSample === 32) return view.getFloat32(offset, true);
    if (format === 3 && bitsPerSample === 64) return view.getFloat64(offset, true);
    if (bitsPerSample === 8) return (view.getUint8(offset) - 128) / 128;
    if (bitsPerSample === 16) return view.getInt16(offset, true) / 32768;
    if (bitsPerSample === 24) {
      let value = bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
      if (value & 0x800000) value |= 0xff000000;
      return value / 8388608;
    }
    if (bitsPerSample === 32) return view.getInt32(offset, true) / 2147483648;
    return 0;
  };
  for (let bin = 0; bin < bins; bin++) {
    const from = firstFrame + bin * framesPerBin;
    const to = Math.min(lastFrame, from + framesPerBin);
    let energy = 0, count = 0;
    for (let frame = from; frame < to; frame++) {
      const base = dataOffset + frame * blockAlign;
      for (let channel = 0; channel < channels; channel++) {
        const sample = readSample(base + channel * bytesPerSample);
        const value = Number.isFinite(sample) ? Math.max(-1, Math.min(1, sample)) : 0;
        energy += value * value;
        count++;
      }
    }
    const rms = count ? Math.sqrt(energy / count) : 0;
    waveformDb[bin] = Math.max(-90, Math.round(20 * Math.log10(Math.max(rms, 1e-5)) * 10) / 10);
  }
  const silences = [];
  let quietStart = -1;
  for (let bin = 0; bin <= bins; bin++) {
    const quiet = bin < bins && waveformDb[bin] <= thresholdDb;
    if (quiet && quietStart < 0) quietStart = bin;
    else if (!quiet && quietStart >= 0) {
      const start = quietStart * framesPerBin / sampleRate;
      const end = Math.min(lastFrame - firstFrame, bin * framesPerBin) / sampleRate;
      if (end - start >= minimumSeconds) silences.push({ start_seconds: start, end_seconds: end });
      quietStart = -1;
    }
  }
  return { silences, waveform_db: waveformDb, waveform_rate: rate };
}
async function uploadGeminiVideo(base64, mimeType, apiKey) {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  const bytes = new Uint8Array(Math.floor(base64.length * 3 / 4) - padding);
  let byteOffset = 0;
  for (let offset = 0; offset < base64.length; offset += 65_536) {
    const binary = atob(base64.slice(offset, Math.min(offset + 65_536, base64.length)));
    for (let index = 0; index < binary.length; index++) bytes[byteOffset++] = binary.charCodeAt(index);
  }
  return uploadGeminiVideoBytes(bytes, mimeType, apiKey);
}
async function uploadGeminiVideoBytes(bytes, mimeType, apiKey) {
  const start = await fetch(`https://generativelanguage.googleapis.com/upload/v1beta/files?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(bytes.byteLength),
      'X-Goog-Upload-Header-Content-Type': mimeType
    },
    body: JSON.stringify({ file: { display_name: `mickey-quickcut-${Date.now()}` } })
  });
  const uploadUrl = start.headers.get('x-goog-upload-url');
  if (!start.ok || !uploadUrl) throw new Error(`Gemini upload initialization failed (${start.status}).`);
  const parsedUploadUrl = new URL(uploadUrl);
  if (parsedUploadUrl.origin !== 'https://generativelanguage.googleapis.com' || !parsedUploadUrl.pathname.startsWith('/upload/v1beta/files/')) {
    throw new Error('Gemini returned an unexpected video upload URL.');
  }
  const uploaded = await fetch(uploadUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize' },
    body: bytes
  });
  const uploadedData = await readJson(uploaded);
  let file = uploadedData.file || uploadedData;
  if (!uploaded.ok || !file.name || !file.uri) throw new Error(`Gemini video upload failed (${uploaded.status}).`);
  for (let attempt = 0; file.state === 'PROCESSING' && attempt < 20; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 2000));
    const status = await fetch(`https://generativelanguage.googleapis.com/v1beta/${file.name}?key=${encodeURIComponent(apiKey)}`);
    const statusData = await readJson(status);
    if (!status.ok) throw new Error(`Gemini video processing check failed (${status.status}).`);
    file = statusData.file || statusData;
  }
  if (file.state !== 'ACTIVE') throw new Error(file.state === 'FAILED' ? 'Gemini could not process the uploaded video.' : 'Gemini video processing timed out.');
  return { name: file.name, uri: file.uri };
}
async function deleteGeminiFile(name, apiKey) {
  try {
    await fetch(`https://generativelanguage.googleapis.com/v1beta/${name}?key=${encodeURIComponent(apiKey)}`, { method: 'DELETE' });
  } catch (_) {}
}
async function proxyMedia(ctx) {
  await authenticate(ctx, false);
  const target = ctx.url.searchParams.get('url');
  let parsed; try { parsed = new URL(target); } catch { return json({ error: 'رابط غير صالح' }, 400, ctx.headers); }
  const host = (parsed.hostname || '').toLowerCase();
  const isPrivateHost = !host || host === 'localhost' || host === '::1' || host === '[::1]' || host.endsWith('.local') || host.endsWith('.internal')
    || /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
  if (!['https:', 'http:'].includes(parsed.protocol) || isPrivateHost) return json({ error: 'رابط غير صالح أو محظور' }, 400, ctx.headers);
  const response = await fetch(parsed.href, { headers: { 'User-Agent': 'Mozilla/5.0' }, redirect: 'follow' });
  if (!response.ok) return json({ error: 'تعذر جلب الوسائط' }, 502, ctx.headers);
  const h = new Headers(ctx.headers); h.set('Content-Type', response.headers.get('Content-Type') || 'application/octet-stream');
  return new Response(response.body, { status: 200, headers: h });
}

async function firestoreUrl(code, env, collection = 'auth_sessions') {
  const id = await sha256(code);
  return `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID || FIREBASE_PROJECT}/databases/(default)/documents/${collection}/${id}?key=${encodeURIComponent(envFirebaseKey(env))}`;
}
async function firestoreCreatePair(code, pair, env, ignoreConflict = false) {
  const id = await sha256(code);
  const url = `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID || FIREBASE_PROJECT}/databases/(default)/documents/auth_sessions?documentId=${id}&key=${encodeURIComponent(envFirebaseKey(env))}`;
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pairFirestoreFields(pair)) });
  if (response.ok || (ignoreConflict && response.status === 409)) return;
  fail(502, 'تعذر إنشاء جلسة الربط في Firestore.');
}
function pairFirestoreFields(pair) {
  const fields = { status: { stringValue: pair.status }, expiresAt: { integerValue: String(pair.expiresAt) } };
  if (pair.status === 'complete') fields.payload = { stringValue: pair.payload };
  return { fields };
}
async function encryptPair(code, values) {
  const keyBytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
  const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt']);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify({ uid: values.uid || '', email: values.email || '', refreshToken: values.refreshToken || '' }));
  const cipherAndTag = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: new TextEncoder().encode('mickey-pairing-v1'), tagLength: 128 }, key, plaintext));
  const tagAt = cipherAndTag.length - 16;
  const combined = new Uint8Array(nonce.length + cipherAndTag.length);
  combined.set(nonce); combined.set(cipherAndTag.slice(tagAt), nonce.length); combined.set(cipherAndTag.slice(0, tagAt), nonce.length + 16);
  return btoa(String.fromCharCode(...combined));
}
async function decryptPair(code, payload) {
  try {
    const all = Uint8Array.from(atob(payload), c => c.charCodeAt(0));
    const keyBytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
    const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['decrypt']);
    const cipherAndTag = new Uint8Array(all.length - 12); cipherAndTag.set(all.slice(28)); cipherAndTag.set(all.slice(12, 28), all.length - 28);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12), additionalData: new TextEncoder().encode('mickey-pairing-v1'), tagLength: 128 }, key, cipherAndTag);
    return JSON.parse(new TextDecoder().decode(plain));
  } catch { return null; }
}
async function pairBegin(ctx) {
  const code = crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
  await firestoreCreatePair(code, { status: 'pending', expiresAt: Math.floor(Date.now() / 1000) + 600 }, ctx.env);
  return json({ success: true, code, expiresIn: 600 }, 200, ctx.headers);
}
async function pairComplete(ctx) {
  const code = String(ctx.body.code || '');
  if (!/^[a-f0-9]{64}$/i.test(code)) return json({ success: false, error: 'رمز الربط غير صالح.' }, 400, ctx.headers);
  const account = await authenticate(ctx);
  const refreshToken = String(ctx.body.refreshToken || '');
  if (refreshToken.length < 20 || refreshToken.length > 4096) return json({ success: false, error: 'تعذر تأمين جلسة الإضافة. أعد تسجيل الدخول ثم حاول مرة أخرى.' }, 400, ctx.headers);
  const url = await firestoreUrl(code, ctx.env);
  let response = await fetch(url);
  if (response.status === 404) { await firestoreCreatePair(code, { status: 'pending', expiresAt: Math.floor(Date.now() / 1000) + 600 }, ctx.env, true); response = await fetch(url); }
  const doc = await readJson(response); const fields = doc.fields || {};
  if (!response.ok) fail(502, 'تعذر قراءة حالة الربط من Firestore.');
  if (fields.status?.stringValue !== 'pending' || Number(fields.expiresAt?.integerValue || 0) < Date.now() / 1000) fail(410, 'انتهت صلاحية طلب الربط. ابدأ الربط من الإضافة مجددًا.');
  const payload = await encryptPair(code, { uid: account.uid, email: account.email, refreshToken });
  const updated = await fetch(url, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pairFirestoreFields({ status: 'complete', expiresAt: Math.floor(Date.now() / 1000) + 600, payload })) });
  if (!updated.ok) fail(502, 'تعذر حفظ اكتمال الربط في Firestore.');
  return json({ success: true }, 200, ctx.headers);
}
async function pairPoll(ctx) {
  const code = String(ctx.body.code || ctx.url.searchParams.get('code') || '');
  if (!/^[a-f0-9]{64}$/i.test(code)) return json({ success: false, error: 'رمز الربط غير صالح.' }, 400, ctx.headers);
  const url = await firestoreUrl(code, ctx.env); let response = await fetch(url);
  if (response.status === 404) { await firestoreCreatePair(code, { status: 'pending', expiresAt: Math.floor(Date.now() / 1000) + 600 }, ctx.env, true); return json({ success: true, status: 'pending' }, 200, ctx.headers); }
  const doc = await readJson(response); if (!response.ok) fail(502, 'تعذر قراءة حالة الربط من Firestore.');
  const fields = doc.fields || {}; const expiry = Number(fields.expiresAt?.integerValue || 0);
  if (expiry < Date.now() / 1000) { await fetch(url, { method: 'DELETE' }); return json({ success: false, error: 'انتهت صلاحية طلب الربط.' }, 410, ctx.headers); }
  if (fields.status?.stringValue !== 'complete') return json({ success: true, status: 'pending' }, 200, ctx.headers);
  const pair = await decryptPair(code, fields.payload?.stringValue || '');
  await fetch(url, { method: 'DELETE' });
  if (!pair) return json({ success: false, error: 'تعذر فك تشفير جلسة الربط.' }, 502, ctx.headers);
  return json({ success: true, status: 'complete', email: pair.email, refreshToken: pair.refreshToken }, 200, ctx.headers);
}

function validateMotionScene(scene) {
  if (!scene || typeof scene !== 'object' || !Array.isArray(scene.elements) || scene.elements.length < 1 || scene.elements.length > 30) {
    fail(400, 'المشهد يجب أن يحتوي من عنصر إلى 30 عنصراً.');
  }
  const idPattern = /^[A-Za-z0-9_-]{1,80}$/;
  const mogrtIds = new Set(['bg_aurora', 'bg_grid', 'text_kinetic', 'text_badge', 'widget_counter', 'widget_donut_ring', 'widget_social_card', 'logo_outro', 'color_matte']);
  const sfxIds = new Set(['whoosh', 'pop', 'click', 'riser']);
  const musicIds = new Set(['social_upbeat', 'kids_playful', 'tech_corporate', 'luxury_ambient', 'cyber_drive', 'cinematic_inspire', 'stats_pulse']);
  const extendedSfxIds = new Set(['impact', 'sparkle', 'soft_whoosh', 'swipe', 'bass_hit', 'notification']);
  for (const [index, item] of scene.elements.entries()) {
    if (!item || !['graphic', 'mogrt', 'color_matte', 'sfx'].includes(item.type)) fail(400, `نوع العنصر ${index + 1} غير مدعوم.`);
    const assetId = item.type === 'sfx' ? item.sfxId : (item.type === 'mogrt' || item.type === 'graphic' ? item.templateId : 'color_matte');
    if (!idPattern.test(String(assetId || ''))) fail(400, `معرّف الأصل في العنصر ${index + 1} غير صالح.`);
    if ((item.type === 'mogrt' || item.type === 'graphic') && !mogrtIds.has(assetId)) fail(400, `قالب غير معروف في العنصر ${index + 1}.`);
    if (item.type === 'sfx' && !sfxIds.has(assetId) && !extendedSfxIds.has(assetId)) fail(400, `مؤثر صوتي غير معروف في العنصر ${index + 1}.`);
    if (['graphic', 'mogrt', 'color_matte'].includes(item.type)) {
      const png = String(item.renderedPng || '');
      if (!/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(png)) fail(400, `الصورة الجاهزة للطبقة ${index + 1} غير موجودة. أعد إرسال المشهد من الموقع بعد تحديثه.`);
      if (png.length > 6 * 1024 * 1024) fail(413, `الصورة الجاهزة للطبقة ${index + 1} كبيرة جداً.`);
    }
    for (const key of ['trackIndex', 'startTime', 'duration']) {
      const value = Number(item[key]);
      if (!Number.isFinite(value) || value < 0 || (key === 'duration' && value === 0)) fail(400, `قيمة ${key} في العنصر ${index + 1} غير صالحة.`);
    }
    if (Number(item.startTime) + Number(item.duration) > 180) fail(400, `العنصر ${index + 1} يتجاوز حد مدة المشهد.`);
  }
  if (scene.music != null) {
    if (!scene.music || !musicIds.has(String(scene.music.musicId || ''))) fail(400, 'اختيار موسيقى الخلفية غير معروف.');
    const volume = Number(scene.music.volume);
    if (!Number.isFinite(volume) || volume < 0.05 || volume > 0.8) fail(400, 'مستوى موسيقى الخلفية غير صالح.');
    const duration = Number(scene.music.duration);
    if (!Number.isFinite(duration) || duration < 1 || duration > 180) fail(400, 'مدة موسيقى الخلفية غير صالحة.');
  }
  const serialized = JSON.stringify(scene);
  if (serialized.length > 18 * 1024 * 1024) fail(413, 'حجم ملفات المشهد أكبر من الحد المسموح. قلل عدد الطبقات الرسومية.');
  return scene;
}

async function submitMotionScene(ctx) {
  const account = await authenticate(ctx);
  const scene = validateMotionScene(ctx.body.scene);
  const assetsBaseUrl = String(ctx.body.assetsBaseUrl || '').replace(/\/$/, '');
  const jobId = crypto.randomUUID();
  const record = { jobId, scene, assetsBaseUrl, status: 'pending', createdAt: Date.now(), expiresAt: Date.now() + 15 * 60 * 1000 };
  await ctx.env.MICKEY_STATE.put(`motion_scene:${account.uid}`, JSON.stringify(record), { expirationTtl: 900 });
  return json({ success: true, jobId, status: 'pending', message: 'المشهد جاهز للاستلام من إضافة Premiere.' }, 200, ctx.headers);
}

async function pollMotionScene(ctx) {
  const account = await authenticate(ctx);
  const key = `motion_scene:${account.uid}`;
  const record = await ctx.env.MICKEY_STATE.get(key, 'json');
  if (!record || record.expiresAt < Date.now()) {
    if (record) await ctx.env.MICKEY_STATE.delete(key);
    return json({ success: true, status: 'empty' }, 200, ctx.headers);
  }
  return json({ success: true, status: 'pending', jobId: record.jobId, scene: record.scene, assetsBaseUrl: record.assetsBaseUrl || '', audioAssetEndpoint: `${ctx.url.origin}${ctx.url.pathname}`, createdAt: record.createdAt }, 200, ctx.headers);
}

async function motionAudioAsset(ctx) {
  const kind = String(ctx.url.searchParams.get('kind') || '');
  const id = String(ctx.url.searchParams.get('id') || '');
  const musicIds = new Set(['social_upbeat', 'kids_playful', 'tech_corporate', 'luxury_ambient', 'cyber_drive', 'cinematic_inspire', 'stats_pulse']);
  const sfxIds = new Set(['whoosh', 'pop', 'click', 'riser', 'impact', 'sparkle', 'soft_whoosh', 'swipe', 'bass_hit', 'notification']);
  if (!['music', 'sfx'].includes(kind) || !(kind === 'music' ? musicIds : sfxIds).has(id)) return json({ success: false, error: 'ملف صوتي غير معروف.' }, 404, ctx.headers);
  const base = String(ctx.env.MOTION_AUDIO_BASE_URL || 'https://mickey-studio-eta.vercel.app/assets/motion-audio').replace(/\/+$/, '');
  let parsed;
  try { parsed = new URL(base); } catch { return json({ success: false, error: 'رابط مكتبة الصوت غير مضبوط على الخادم.' }, 503, ctx.headers); }
  if (parsed.protocol !== 'https:') return json({ success: false, error: 'يجب أن يكون مصدر ملفات الصوت HTTPS.' }, 503, ctx.headers);
  const upstream = await fetch(`${base}/${kind}/${encodeURIComponent(id)}.wav`, { cf: { cacheTtl: 86400, cacheEverything: true } }).catch(() => null);
  if (!upstream?.ok) return json({ success: false, error: `ملف الصوت ${id} غير متاح حالياً.` }, 404, ctx.headers);
  const headers = new Headers(ctx.headers);
  headers.set('Content-Type', 'audio/wav');
  headers.set('Cache-Control', 'public, max-age=86400, s-maxage=604800');
  return new Response(await upstream.arrayBuffer(), { status: 200, headers });
}

async function acknowledgeMotionScene(ctx) {
  const account = await authenticate(ctx);
  const key = `motion_scene:${account.uid}`;
  const record = await ctx.env.MICKEY_STATE.get(key, 'json');
  if (!record || record.jobId !== String(ctx.body.jobId || '')) return json({ success: false, error: 'المشهد غير موجود أو تم استلامه مسبقاً.' }, 404, ctx.headers);
  await ctx.env.MICKEY_STATE.delete(key);
  return json({ success: true, status: 'complete' }, 200, ctx.headers);
}

async function adminProviderKeys(ctx, save) {
  const account = await authenticate(ctx, true);
  let pool = await ctx.env.MICKEY_STATE.get('gemini_pool', 'json') || [];
  const firestorePool = parseProviderKeys(account.geminiProviderKeysJson);
  if (!pool.length && firestorePool.length) {
    pool = firestorePool;
    await ctx.env.MICKEY_STATE.put('gemini_pool', JSON.stringify(pool));
  }
  if (!save) {
    if (pool.length && account.geminiProviderKeysJson !== JSON.stringify(pool)) {
      await updateUserProfileField(account, ctx.env, 'geminiProviderKeysJson', { stringValue: JSON.stringify(pool) });
    }
    return json(await getGeminiKeys(ctx.env), 200, ctx.headers);
  }
  if (ctx.body.clearGemini) pool = [];
  const raw = ctx.body.geminiKeys ?? ctx.body.geminiKey ?? ctx.body.key ?? ctx.body.apiKey ?? '';
  const incoming = Array.isArray(raw) ? raw : String(raw).split(/[\r\n,;]+/);
  const existing = new Set(pool.map(item => item.key)); let added = 0;
  for (const candidateValue of incoming) {
    const candidate = String(candidateValue || '').trim();
    if (!/^[A-Za-z0-9_.-]{30,120}$/.test(candidate) || candidate.startsWith('mk_') || existing.has(candidate)) continue;
    existing.add(candidate); added++; pool.push({ id: `key_${crypto.randomUUID()}`, key: candidate, label: ctx.body.label || `مفتاح #${pool.length + 1}`, status: 'active', added_at: nowIso() });
  }
  await updateUserProfileField(account, ctx.env, 'geminiProviderKeysJson', { stringValue: JSON.stringify(pool) });
  await ctx.env.MICKEY_STATE.put('gemini_pool', JSON.stringify(pool));
  const result = await getGeminiKeys(ctx.env);
  return json({ ...result, added_count: added }, 200, ctx.headers);
}
function parseProviderKeys(serialized) {
  try {
    const value = JSON.parse(serialized || '[]');
    return Array.isArray(value) ? value.filter(item => item && typeof item.key === 'string') : [];
  } catch { return []; }
}
async function deleteGeminiKey(ctx) {
  const account = await authenticate(ctx, true);
  const target = String(ctx.body.key_id || ctx.body.id || ctx.body.key || '');
  let pool = await ctx.env.MICKEY_STATE.get('gemini_pool', 'json') || [];
  if (!pool.length) pool = parseProviderKeys(account.geminiProviderKeysJson);
  const next = pool.filter(item => item.id !== target && item.key !== target);
  if (next.length === pool.length) return json({ success: false, message: 'لم يتم العثور على المفتاح المطلوب', gemini_pool: (await getGeminiKeys(ctx.env)).gemini_pool }, 200, ctx.headers);
  await updateUserProfileField(account, ctx.env, 'geminiProviderKeysJson', { stringValue: JSON.stringify(next) });
  await ctx.env.MICKEY_STATE.put('gemini_pool', JSON.stringify(next));
  return json({ success: true, message: 'تم حذف المفتاح من حوض التدوير بنجاح', gemini_pool: (await getGeminiKeys(ctx.env)).gemini_pool }, 200, ctx.headers);
}
async function testGeminiKey(ctx) {
  const account = await authenticate(ctx, true);
  const pool = await ctx.env.MICKEY_STATE.get('gemini_pool', 'json') || [];
  const item = pool.find(x => x.id === (ctx.body.key_id || ctx.body.id));
  const key = String(ctx.body.key || item?.key || '');
  if (!key) return json({ success: false, error: 'لم يتم تحديد مفتاح للفحص' }, 400, ctx.headers);
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${encodeURIComponent(key)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contents: [{ parts: [{ text: 'ping' }] }], generationConfig: { maxOutputTokens: 5 } }) });
  if (item) {
    item.status = response.ok ? 'active' : response.status === 429 ? 'quota_exceeded' : 'invalid'; item.last_tested = nowIso();
    await updateUserProfileField(account, ctx.env, 'geminiProviderKeysJson', { stringValue: JSON.stringify(pool) });
    await ctx.env.MICKEY_STATE.put('gemini_pool', JSON.stringify(pool));
  }
  return json({ success: response.ok, message: response.ok ? 'المفتاح يعمل بنجاح والصلاحية نشطة ✓' : undefined, error: response.ok ? undefined : (response.status === 429 ? 'تم استهلاك حصة هذا المفتاح' : 'مفتاح غير صالح أو معطل'), http_code: response.status, gemini_pool: (await getGeminiKeys(ctx.env)).gemini_pool }, 200, ctx.headers);
}
async function generateApiKey(ctx) {
  const account = await authenticate(ctx, true);
  const keys = await ctx.env.MICKEY_STATE.get('api_keys', 'json') || [];
  const entry = { id: `key_${Date.now()}`, key: `mk_live_${crypto.randomUUID().replaceAll('-', '')}`, name: String(ctx.body.name || 'مفتاح مطور جديد').slice(0, 100), created_at: nowIso(), last_used: null, requests_count: 0, status: 'active', uid: account.uid };
  keys.push(entry); await ctx.env.MICKEY_STATE.put('api_keys', JSON.stringify(keys));
  return json({ success: true, message: 'تم إنشاء مفتاح API بنجاح', key: entry }, 200, ctx.headers);
}
async function listApiKeys(ctx) { const keys = await ctx.env.MICKEY_STATE.get('api_keys', 'json') || []; return json({ success: true, keys }, 200, ctx.headers); }
async function revokeApiKey(ctx) {
  const target = ctx.body.key || ctx.body.id; const keys = await ctx.env.MICKEY_STATE.get('api_keys', 'json') || []; let changed = false;
  for (const item of keys) if (item.key === target || item.id === target) { item.status = 'revoked'; changed = true; }
  if (changed) await ctx.env.MICKEY_STATE.put('api_keys', JSON.stringify(keys));
  return json({ success: changed, message: changed ? 'تم إيقاف صلاحية المفتاح بنجاح' : 'لم يتم العثور على المفتاح' }, 200, ctx.headers);
}
function apiDocs(ctx) { return { title: 'Mickey Studio AI Gateway REST API', version: '4.0.0', description: 'واجهة برمجة تطبيقات للصور والصوت والتعليق الصوتي.', base_url: `${ctx.url.origin}/api.php`, auth_format: 'Authorization: Bearer mk_live_YOUR_KEY', endpoints: ['transcribe_audio', 'generate_image', 'generate_tts', 'enhance_prompt', 'refine_voiceover', 'status'] }; }

// =====================================================================
// QUOTA TELEMETRY & LIVE PROVIDER HEALTH (Cloudflare Worker/AI + Groq)
// =====================================================================
function utcDayKey() { return new Date().toISOString().slice(0, 10); }
function nextUtcResetIso() {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0)).toISOString();
}
function mapActionToToolCategory(action) {
  if (action === 'generate_image') return 'images';
  if (action === 'generate_tts' || action === 'refine_voiceover') return 'voice';
  if (action === 'transcribe_audio' || action === 'proofread_captions') return 'transcription';
  if (action === 'generate_motion_scene' || action === 'motion_ai_generate' || action === 'motion_scene_submit') return 'motion_ai';
  if (['analyze_video_silence', 'detect_viral_clips', 'generate_chapters', 'detect_censor_words'].includes(action)) return 'video';
  return 'other';
}
function defaultQuotaTelemetry(env, day = utcDayKey()) {
  return {
    day,
    updated_at: nowIso(),
    worker: {
      requests_total: 0,
      by_tool: { images: 0, voice: 0, transcription: 0, motion_ai: 0, video: 0, other: 0 }
    },
    cloudflare_ai: {
      bound: Boolean(env?.AI && typeof env.AI.run === 'function'),
      requests: 0,
      estimated_neurons: 0,
      limit_neurons: 10000,
      quota_exceeded: false,
      last_model: '',
      last_error: '',
      last_error_at: '',
      last_ok_at: '',
      last_checked_at: ''
    },
    groq: {
      configured: Boolean(env?.GROQ_API_KEY),
      whisper_requests: 0,
      chat_requests: 0,
      audio_seconds_est: 0,
      audio_limit_daily_seconds: 28800,
      limit_requests: null,
      remaining_requests: null,
      reset_requests: '',
      limit_tokens: null,
      remaining_tokens: null,
      reset_tokens: '',
      rate_limited: false,
      retry_after_sec: 0,
      rate_limited_until: 0,
      last_status: 0,
      last_model: '',
      last_error: '',
      last_ok_at: '',
      last_checked_at: ''
    }
  };
}
async function readTelemetry(env, day = utcDayKey()) {
  if (!env?.MICKEY_STATE) return defaultQuotaTelemetry(env, day);
  const key = `quota_telemetry:${day}`;
  const stored = await env.MICKEY_STATE.get(key, 'json').catch(() => null);
  const base = defaultQuotaTelemetry(env, day);
  if (!stored || typeof stored !== 'object') return base;
  return {
    ...base,
    ...stored,
    worker: { ...base.worker, ...(stored.worker || {}), by_tool: { ...base.worker.by_tool, ...(stored.worker?.by_tool || {}) } },
    cloudflare_ai: { ...base.cloudflare_ai, ...(stored.cloudflare_ai || {}), bound: Boolean(env?.AI && typeof env.AI.run === 'function') },
    groq: { ...base.groq, ...(stored.groq || {}), configured: Boolean(env?.GROQ_API_KEY) }
  };
}
async function mutateTelemetry(env, mutator) {
  if (!env?.MICKEY_STATE) return defaultQuotaTelemetry(env);
  const day = utcDayKey();
  const key = `quota_telemetry:${day}`;
  const current = await readTelemetry(env, day);
  try { mutator(current); } catch (_) {}
  current.updated_at = nowIso();
  await env.MICKEY_STATE.put(key, JSON.stringify(current), { expirationTtl: 8 * 86400 }).catch(() => {});
  return current;
}
function queueTelemetry(ctx, mutator) {
  const p = mutateTelemetry(ctx.env, mutator);
  if (ctx.executionCtx && typeof ctx.executionCtx.waitUntil === 'function') {
    ctx.executionCtx.waitUntil(p);
  }
  return p;
}
function queueWorkerRequestTelemetry(ctx, category) {
  return queueTelemetry(ctx, t => {
    t.worker.requests_total = (Number(t.worker.requests_total) || 0) + 1;
    if (category && category !== 'other' && t.worker.by_tool[category] !== undefined) {
      t.worker.by_tool[category] = (Number(t.worker.by_tool[category]) || 0) + 1;
    } else {
      t.worker.by_tool.other = (Number(t.worker.by_tool.other) || 0) + 1;
    }
  });
}
function queueCloudflareAiTelemetry(ctx, meta = {}) {
  return queueTelemetry(ctx, t => applyCloudflareAiMeta(t, meta));
}
function applyCloudflareAiMeta(t, meta = {}) {
  t.cloudflare_ai.requests = (Number(t.cloudflare_ai.requests) || 0) + 1;
  if (Number(meta.neurons) > 0) {
    t.cloudflare_ai.estimated_neurons = (Number(t.cloudflare_ai.estimated_neurons) || 0) + Number(meta.neurons);
  }
  if (meta.model) t.cloudflare_ai.last_model = String(meta.model);
  if (meta.checked) t.cloudflare_ai.last_checked_at = nowIso();
  if (meta.ok) {
    t.cloudflare_ai.quota_exceeded = false;
    t.cloudflare_ai.last_ok_at = nowIso();
    t.cloudflare_ai.last_error = '';
  } else {
    if (meta.quotaExceeded) t.cloudflare_ai.quota_exceeded = true;
    if (meta.error) {
      t.cloudflare_ai.last_error = String(meta.error).slice(0, 200);
      t.cloudflare_ai.last_error_at = nowIso();
    }
  }
}
function applyGroqResponseMeta(t, gRes, meta = {}) {
  if (meta.kind === 'whisper') t.groq.whisper_requests = (Number(t.groq.whisper_requests) || 0) + 1;
  else if (meta.kind === 'chat') t.groq.chat_requests = (Number(t.groq.chat_requests) || 0) + 1;
  if (Number(meta.audioSeconds) > 0) {
    t.groq.audio_seconds_est = Number(((Number(t.groq.audio_seconds_est) || 0) + Number(meta.audioSeconds)).toFixed(1));
  }
  if (meta.model) t.groq.last_model = String(meta.model);
  if (meta.checked) t.groq.last_checked_at = nowIso();
  if (gRes && gRes.headers) {
    t.groq.last_status = gRes.status;
    const lr = gRes.headers.get('x-ratelimit-limit-requests');
    const rr = gRes.headers.get('x-ratelimit-remaining-requests');
    const rsr = gRes.headers.get('x-ratelimit-reset-requests');
    const lt = gRes.headers.get('x-ratelimit-limit-tokens');
    const rt = gRes.headers.get('x-ratelimit-remaining-tokens');
    const rst = gRes.headers.get('x-ratelimit-reset-tokens');
    const ra = gRes.headers.get('retry-after');
    if (lr !== null && lr !== '') t.groq.limit_requests = Number(lr);
    if (rr !== null && rr !== '') t.groq.remaining_requests = Number(rr);
    if (rsr) t.groq.reset_requests = String(rsr);
    if (lt !== null && lt !== '') t.groq.limit_tokens = Number(lt);
    if (rt !== null && rt !== '') t.groq.remaining_tokens = Number(rt);
    if (rst) t.groq.reset_tokens = String(rst);
    if (gRes.status === 429 || (rr !== null && Number(rr) <= 0)) {
      const waitSec = Number(ra) > 0 ? Number(ra) : 60;
      t.groq.rate_limited = true;
      t.groq.retry_after_sec = waitSec;
      t.groq.rate_limited_until = Date.now() + waitSec * 1000;
    }
  }
  if (meta.ok) {
    t.groq.rate_limited = false;
    t.groq.retry_after_sec = 0;
    t.groq.rate_limited_until = 0;
    t.groq.last_ok_at = nowIso();
    t.groq.last_error = '';
  } else if (meta.error) {
    t.groq.last_error = String(meta.error).slice(0, 220);
  }
}
function queueGroqTelemetry(ctx, gRes, meta = {}) {
  return queueTelemetry(ctx, t => applyGroqResponseMeta(t, gRes, meta));
}
function buildQuotaSnapshot(t) {
  const now = Date.now();
  const groqLimited = Boolean(t.groq.rate_limited && (!t.groq.rate_limited_until || t.groq.rate_limited_until > now));
  const retryRemainingSec = groqLimited && t.groq.rate_limited_until > now ? Math.ceil((t.groq.rate_limited_until - now) / 1000) : 0;
  const workerReq = Number(t.worker.requests_total || 0);
  const workerLimit = 100000;
  const neuronsUsed = Number(t.cloudflare_ai.estimated_neurons || 0);
  const neuronsLimit = Number(t.cloudflare_ai.limit_neurons || 10000);
  const audioUsed = Number(t.groq.audio_seconds_est || 0);
  const audioLimit = Number(t.groq.audio_limit_daily_seconds || 28800);
  const resetIso = nextUtcResetIso();
  const msToReset = Math.max(0, new Date(resetIso).getTime() - now);
  return {
    day: t.day,
    updated_at: t.updated_at,
    reset_utc: resetIso,
    reset_in_minutes: Math.round(msToReset / 60000),
    worker: {
      requests_today: workerReq,
      daily_free_limit: workerLimit,
      remaining_estimate: Math.max(0, workerLimit - workerReq),
      percent_used: Math.min(100, Number(((workerReq / workerLimit) * 100).toFixed(2)))
    },
    cloudflare_ai: {
      ...t.cloudflare_ai,
      remaining_neurons_estimate: t.cloudflare_ai.quota_exceeded ? 0 : Math.max(0, neuronsLimit - neuronsUsed),
      percent_used: t.cloudflare_ai.quota_exceeded ? 100 : Math.min(100, Number(((neuronsUsed / neuronsLimit) * 100).toFixed(1)))
    },
    groq: {
      ...t.groq,
      rate_limited: groqLimited,
      retry_after_remaining_sec: retryRemainingSec,
      audio_remaining_seconds_est: Math.max(0, Math.round(audioLimit - audioUsed)),
      audio_percent_used: Math.min(100, Number(((audioUsed / audioLimit) * 100).toFixed(1)))
    }
  };
}
async function adminSystemHealth(ctx) {
  await authenticate(ctx, true);
  const keysInfo = await getGeminiKeys(ctx.env);
  const total = keysInfo.gemini_pool?.length || (keysInfo.has_key ? 1 : 0);
  const active = (keysInfo.gemini_pool || []).filter(k => k.status === 'active').length || (keysInfo.has_key ? 1 : 0);
  const t = await readTelemetry(ctx.env);
  const snap = buildQuotaSnapshot(t);
  const warn = (!keysInfo.has_key && !snap.groq.configured && !snap.cloudflare_ai.bound) || snap.cloudflare_ai.quota_exceeded || snap.groq.rate_limited;
  return json({
    success: true,
    status: warn ? 'warning' : 'healthy',
    message: warn ? 'تنبيه: بعض المزودين وصلوا للحد أو غير مهيئين' : 'النظام سليم والخدمات متاحة',
    keys: { active, total },
    quota: snap
  }, 200, ctx.headers);
}
async function adminGetStats(ctx) {
  await authenticate(ctx, true);
  const t = await readTelemetry(ctx.env);
  const byTool = t.worker.by_tool || {};
  const total = Number(byTool.images || 0) + Number(byTool.voice || 0) + Number(byTool.transcription || 0) + Number(byTool.motion_ai || 0) + Number(byTool.video || 0);
  return json({
    success: true,
    day: t.day,
    usage: { total, by_tool: byTool },
    quota: buildQuotaSnapshot(t)
  }, 200, ctx.headers);
}
async function adminCheckProviderQuotas(ctx) {
  await authenticate(ctx, true);
  const probes = { groq: null, cloudflare_ai: null };

  // 1. Live lightweight Groq probe (~1 token chat ping to read real x-ratelimit-* headers & 429 status)
  if (!ctx.env.GROQ_API_KEY) {
    probes.groq = { ok: false, configured: false, status: 0, message: 'مفتاح GROQ_API_KEY غير مضاف في إعدادات Worker.' };
  } else {
    try {
      const gRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ctx.env.GROQ_API_KEY}` },
        body: JSON.stringify({ model: 'llama-3.1-8b-instant', max_tokens: 1, temperature: 0, messages: [{ role: 'user', content: 'ping' }] })
      });
      const errText = gRes.ok ? '' : await gRes.text().catch(() => '');
      await mutateTelemetry(ctx.env, t => applyGroqResponseMeta(t, gRes, { kind: 'probe', model: 'llama-3.1-8b-instant', ok: gRes.ok, error: errText, checked: true }));
      probes.groq = {
        ok: gRes.ok,
        configured: true,
        status: gRes.status,
        rate_limited: gRes.status === 429,
        remaining_requests: gRes.headers.get('x-ratelimit-remaining-requests'),
        limit_requests: gRes.headers.get('x-ratelimit-limit-requests'),
        reset_requests: gRes.headers.get('x-ratelimit-reset-requests'),
        message: gRes.ok ? 'مفتاح Groq متصل ويعمل بنجاح ✓' : (gRes.status === 429 ? 'تم بلوغ حد Groq مؤقتاً (429).' : `فشل فحص Groq (${gRes.status}).`)
      };
    } catch (err) {
      probes.groq = { ok: false, configured: true, status: 0, message: err?.message || 'تعذر الاتصال بخادم Groq.' };
    }
  }

  // 2. Live lightweight Cloudflare Workers AI probe (< 1 Neuron)
  if (!ctx.env.AI || typeof ctx.env.AI.run !== 'function') {
    probes.cloudflare_ai = { ok: false, bound: false, quota_exceeded: false, message: 'ربط Workers AI غير مفعّل.' };
  } else {
    try {
      await ctx.env.AI.run('@cf/meta/llama-3.1-8b-instruct-fast', {
        messages: [{ role: 'user', content: 'ok' }],
        max_tokens: 1,
        temperature: 0
      });
      await mutateTelemetry(ctx.env, t => applyCloudflareAiMeta(t, { neurons: 1, model: '@cf/meta/llama-3.1-8b-instruct-fast', ok: true, checked: true }));
      probes.cloudflare_ai = { ok: true, bound: true, quota_exceeded: false, message: 'حصة Cloudflare Workers AI متاحة وتعمل الآن ✓' };
    } catch (err) {
      const msg = String(err?.message || err || '');
      const isQuota = /quota|neuron|daily limit|exceed|3036/i.test(msg);
      await mutateTelemetry(ctx.env, t => applyCloudflareAiMeta(t, { neurons: 0, model: '@cf/meta/llama-3.1-8b-instruct-fast', ok: false, quotaExceeded: isQuota, error: msg, checked: true }));
      probes.cloudflare_ai = {
        ok: false,
        bound: true,
        quota_exceeded: isQuota,
        message: isQuota ? 'انتهت حصة الـ 10,000 Neurons المجانية اليوم في Cloudflare AI!' : `خطأ Workers AI: ${msg.slice(0, 140)}`
      };
    }
  }

  const latest = await readTelemetry(ctx.env);
  return json({
    success: true,
    probes,
    quota: buildQuotaSnapshot(latest)
  }, 200, ctx.headers);
}
async function adminGetAuditLogs(ctx) {
  await authenticate(ctx, true);
  const logs = await ctx.env.MICKEY_STATE?.get('admin_audit_logs', 'json').catch(() => null);
  return json({ success: true, logs: Array.isArray(logs) ? logs : [] }, 200, ctx.headers);
}
