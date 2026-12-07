/**
 * functions/api/eod-report-konsinyasi.js
 * Cloudflare Pages Function — POST /api/eod-report-konsinyasi
 * 
 * Sprint 2: Kirim laporan tutup konsinyasi ke owner via WA.
 * - Mode "test" (default): return preview, tidak kirim WA
 * - Mode "live": kirim via Fonnte (butuh env WA_FONNTE_TOKEN + OWNER_WA_NUMBER)
 * 
 * Body: { settlementDate, reportText, mode, supplierCount, totalBayar }
 */

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Requested-With",
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json; charset=utf-8" }
  });
}

export async function onRequest(context) {
  const { request, env } = context;
  const method = request.method.toUpperCase();

  if (method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (method !== 'POST') {
    return jsonResponse({ success: false, error: 'Method not allowed. Use POST.' }, 405);
  }

  const body = await request.json().catch(() => ({}));
  const settlementDate = String(body.settlementDate || '').trim();
  const reportText = String(body.reportText || '').trim();
  const mode = String(body.mode || 'test').toLowerCase();
  const supplierCount = Number(body.supplierCount) || 0;
  const totalBayar = Number(body.totalBayar) || 0;

  if (!reportText) {
    return jsonResponse({ success: false, error: 'reportText wajib diisi' }, 400);
  }

  // Setup Firebase REST
  const dbUrl = (env.FIREBASE_DATABASE_URL || "https://digitalculinary-app-default-rtdb.asia-southeast1.firebasedatabase.app").replace(/\/$/, "");
  const apiKey = env.FIREBASE_API_KEY || "";
  const auth = apiKey ? `?auth=${encodeURIComponent(apiKey)}` : '';
      // ✅ Multi-owner WA: baca dari Firebase dulu, fallback ke env var
    let ownerWaRaw = '';
    try {
      const ownersRes = await fetch(`${dbUrl}/site_config/ownerWaNumbers.json${auth}`);
      if (ownersRes.ok) {
        const ownersData = await ownersRes.json();
        if (Array.isArray(ownersData) && ownersData.length > 0) {
          ownerWaRaw = ownersData.map(n => String(n).trim()).filter(Boolean).join(',');
          console.log('[EOD-REPORT] Owners from Firebase:', ownersData.length, 'numbers');
        } else if (typeof ownersData === 'string' && ownersData.trim()) {
          ownerWaRaw = ownersData.trim();
          console.log('[EOD-REPORT] Owner from Firebase (string):', ownerWaRaw.slice(0, 8) + '****');
        }
      }
    } catch (e) {
      console.warn('[EOD-REPORT] Fetch ownerWaNumbers note:', e.message);
    }
    // Fallback ke env var kalau Firebase kosong
    if (!ownerWaRaw) {
      ownerWaRaw = String(env.OWNER_WA_NUMBER || '').trim();
      console.log('[EOD-REPORT] Owner from env var (fallback)');
    }
    const ownerWaList = ownerWaRaw.split(',').map(s => s.trim()).filter(Boolean);
    const ownerWa = ownerWaList.join(',');
    console.log('[EOD-REPORT] Final owners:', ownerWaList.length, 'recipients');
  const logKey = `eod_${settlementDate || 'unknown'}_${Date.now()}`;
  const logPayload = {
    at: Date.now(),
    iso: new Date().toISOString(),
    type: 'eod_report_konsinyasi',
    settlementDate,
    mode,
    supplierCount,
    totalBayar,
    reportText,
    status: 'pending',
    provider: null,
    waResult: null
  };

  // === MODE TEST ===
  if (mode === 'test') {
    logPayload.status = 'test_only';
    try {
      await fetch(`${dbUrl}/notifications_log/${logKey}.json${auth}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(logPayload)
      });
    } catch (e) {
      console.warn('[EOD-REPORT] Log error:', e.message);
    }

    return jsonResponse({
      success: true,
      mode: 'test',
      message: 'Mode test — laporan tidak dikirim ke WA.',
      preview: reportText,
      logKey
    }, 200);
  }

  // === MODE LIVE ===
  if (mode === 'live') {
    const provider = String(env.WA_PROVIDER || 'fonnte').toLowerCase();
    logPayload.provider = provider;

    // ✅ Support multi-recipient (comma-separated)
    // ✅ Opsi C: Baca owner WA dari Firebase dulu, fallback ke env var
    let ownerWaRaw = '';
    let ownerWaSource = 'none';
    try {
      const ownersRes = await fetch(`${dbUrl}/site_config/ownerWaNumbers.json${auth}`);
      if (ownersRes.ok) {
        const ownersData = await ownersRes.json();
        if (Array.isArray(ownersData) && ownersData.length > 0) {
          ownerWaRaw = ownersData.map(n => String(n).trim()).filter(Boolean).slice(0, 5).join(',');
          ownerWaSource = 'firebase_array';
          console.log('[EOD-REPORT] Owners from Firebase (array):', ownersData.length, 'numbers');
        } else if (typeof ownersData === 'string' && ownersData.trim()) {
          ownerWaRaw = ownersData.trim();
          ownerWaSource = 'firebase_string';
          console.log('[EOD-REPORT] Owner from Firebase (string)');
        }
      }
    } catch (e) {
      console.warn('[EOD-REPORT] Fetch ownerWaNumbers note:', e.message);
    }

    if (!ownerWaRaw) {
      ownerWaRaw = String(env.OWNER_WA_NUMBER || '').trim();
      ownerWaSource = 'env_var';
      console.log('[EOD-REPORT] Owner from env var (fallback)');
    }

    const ownerWaList = ownerWaRaw.split(',').map(s => s.trim()).filter(Boolean).slice(0, 5);
    const ownerWa = ownerWaList.join(',');

    console.log('[EOD-REPORT] Final owners:', ownerWaList.length, 'recipients from', ownerWaSource);

    if (!ownerWa) {
      logPayload.status = 'failed_no_owner';
      await fetch(`${dbUrl}/notifications_log/${logKey}.json${auth}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(logPayload)
      }).catch(() => {});
      return jsonResponse({ success: false, error: 'Tidak ada OWNER_WA_NUMBER di Firebase maupun env var' }, 500);
    }

        // ✅ EOD Prefix Dinamis: baca brandName dari Firebase, fallback ke env
    let brandName = '';
    try {
      const brandRes = await fetch(`${dbUrl}/site_config/brandName.json${auth}`);
      if (brandRes.ok) {
        const brandVal = await brandRes.json();
        if (brandVal && typeof brandVal === 'string' && brandVal.trim()) {
          brandName = brandVal.trim();
          console.log('[EOD-REPORT] brandName from Firebase:', brandName);
        }
      }
    } catch (e) {
      console.warn('[EOD-REPORT] Fetch brandName note:', e.message);
    }

    // Prefix: [NamaToko] kalau brandName ada; fallback ke env kalau kosong
    let prefix = '';
    if (brandName) {
      prefix = `[${brandName}] `;
    } else {
      prefix = String(env.EOD_HEADER_PREFIX || '');
      console.log('[EOD-REPORT] brandName kosong, pakai env EOD_HEADER_PREFIX');
    }
    const finalMessage = prefix ? (prefix + reportText) : reportText;

            if (provider === 'fonnte') {
      const token = String(env.WA_FONNTE_TOKEN || '').trim();

      // ✅ Kirim WA (dengan try-catch terpisah) — HANYA jika token ada
      let waSuccess = false;
      if (token) {
        try {
          const form = new URLSearchParams();
          form.append('target', ownerWa);
          form.append('message', finalMessage);
          form.append('countryCode', '62');

          const fRes = await fetch('https://api.fonnte.com/send', {
            method: 'POST',
            headers: {
              'Authorization': token,
              'Content-Type': 'application/x-www-form-urlencoded'
            },
            body: form.toString()
          });

          const fJson = await fRes.json().catch(() => ({}));
          logPayload.waResult = fJson;
          waSuccess = fRes.ok;
          logPayload.status = fRes.ok ? 'sent' : 'failed_http';
          logPayload.waError = waSuccess ? null : fJson;

          await fetch(`${dbUrl}/notifications_log/${logKey}.json${auth}`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(logPayload)
          }).catch(() => {});
        } catch (err) {
          logPayload.status = 'failed_exception';
          logPayload.waResult = { error: err.message };
          logPayload.waError = err.message;
          await fetch(`${dbUrl}/notifications_log/${logKey}.json${auth}`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(logPayload)
          }).catch(() => {});
        }
      } else {
        // Token WA tidak ada — log tapi LANJUTKAN ke Telegram
        logPayload.waResult = { error: 'WA_FONNTE_TOKEN tidak diset' };
        logPayload.waError = 'WA_FONNTE_TOKEN tidak diset';
        console.warn('[EOD-REPORT] WA_FONNTE_TOKEN tidak diset, melewati pengiriman WA');
      }

      // ✅ TELEGRAM: Kirim ke Telegram (Terpisah dari WA, jalan walau WA gagal/token kosong)
      const telegramToken = String(body.telegramBotToken || env.TELEGRAM_BOT_TOKEN || '').trim();
      const telegramChatId = String(body.telegramChatId || env.TELEGRAM_CHAT_ID || '').trim();
      
      if (telegramToken && telegramChatId) {
        try {
          const tgUrl = `https://api.telegram.org/bot${telegramToken}/sendMessage`;
          const tgRes = await fetch(tgUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: telegramChatId,
              text: finalMessage,
              parse_mode: 'Markdown'
            })
          });
          
          const tgJson = await tgRes.json().catch(() => ({}));
          logPayload.tgResult = tgJson;
          logPayload.tgStatus = tgRes.ok ? 'sent' : 'failed';
          
          if (tgRes.ok) {
            console.log('[EOD-REPORT] ✅ Telegram sent successfully');
          } else {
            console.warn('[EOD-REPORT] Telegram failed:', tgJson);
          }
        } catch (tgErr) {
          console.warn('[EOD-REPORT] Telegram error:', tgErr.message);
          logPayload.tgError = tgErr.message;
        }
      }

            // ✅ overallSuccess = true jika WA BERHASIL ATAU Telegram BERHASIL
      const tgSuccess = logPayload.tgStatus === 'sent';
      const overallSuccess = waSuccess || tgSuccess;
      
      let responseMessage = '';
      if (waSuccess && tgSuccess) responseMessage = 'Laporan terkirim ke WA & Telegram.';
      else if (waSuccess) responseMessage = 'Laporan terkirim ke WA owner.';
      else if (tgSuccess) responseMessage = 'Laporan terkirim ke Telegram (WA tidak dikirim/token kosong).';
      else responseMessage = 'Gagal kirim ke WA maupun Telegram.';

      return jsonResponse({
        success: overallSuccess,
        mode: 'live',
        provider: 'fonnte',
        message: responseMessage,
        waResult: logPayload.waResult,
        tgResult: logPayload.tgResult,
        tgStatus: logPayload.tgStatus,
        logKey
      }, overallSuccess ? 200 : 502);
    }

    return jsonResponse({ success: false, error: `Provider '${provider}' belum didukung` }, 400);
  }

  return jsonResponse({ success: false, error: `Mode '${mode}' tidak valid. Gunakan 'test' atau 'live'.` }, 400);
}
