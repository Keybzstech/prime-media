import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../supabaseClient';

// Supabase Storage bucket used for optional file uploads (create it as a PUBLIC bucket).
const MEDIA_BUCKET = 'ad-media';
const MAX_IMAGE_MB = 5;
const MAX_VIDEO_MB = 50;


// Native browser-canvas conversion; no extra npm packages or database columns.
// Header creative stays very wide and deliberately short.
const AD_IMAGE_SIZES = {
  header: { width: 1240, height: 125, label: 'Header banner' },
  sidebar: { width: 300, height: 300, label: 'Sidebar' },
  article: { width: 760, height: 380, label: 'In-article' },
  overlay: { width: 310, height: 210, label: 'Floating overlay' }
};

function imageTargetFor(placement, displayStyle) {
  if (displayStyle === 'overlay') return AD_IMAGE_SIZES.overlay;
  if (['header', 'header_top', 'header_bottom'].includes(placement)) return AD_IMAGE_SIZES.header;
  if (['article', 'article_top', 'article_middle', 'article_bottom'].includes(placement)) return AD_IMAGE_SIZES.article;
  return AD_IMAGE_SIZES.sidebar;
}

function bytesLabel(bytes) {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(2)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function loadLocalImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('This image could not be opened. Use a normal JPG, PNG or WebP file.'));
    };
    img.src = url;
  });
}

async function prepareAdvertImage(file, target, backgroundStyle) {
  const img = await loadLocalImage(file);
  if (!img.naturalWidth || !img.naturalHeight) throw new Error('Image has invalid dimensions.');

  const canvas = document.createElement('canvas');
  canvas.width = target.width;
  canvas.height = target.height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Browser image processing is unavailable.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  if (backgroundStyle === 'blur') {
    // Fill the panoramic frame using a soft copy of the same image as background.
    // The original creative goes on top UNCROPPED and UNSQUASHED.
    const scale = Math.max(target.width / img.naturalWidth, target.height / img.naturalHeight);
    const w = img.naturalWidth * scale;
    const h = img.naturalHeight * scale;
    ctx.save();
    ctx.filter = 'blur(20px) brightness(0.75)';
    ctx.drawImage(img, (target.width - w) / 2 - 22, (target.height - h) / 2 - 22, w + 44, h + 44);
    ctx.restore();
    ctx.fillStyle = 'rgba(14,23,42,0.08)';
    ctx.fillRect(0, 0, target.width, target.height);
  } else {
    ctx.fillStyle = '#f1f4f8';
    ctx.fillRect(0, 0, target.width, target.height);
  }

  const margin = target.width >= 1000 ? 3 : 2;
  const factor = Math.min((target.width - 2 * margin) / img.naturalWidth,
    (target.height - 2 * margin) / img.naturalHeight);
  const drawWidth = img.naturalWidth * factor;
  const drawHeight = img.naturalHeight * factor;
  ctx.drawImage(img, (target.width - drawWidth) / 2, (target.height - drawHeight) / 2, drawWidth, drawHeight);

  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob(result => result ? resolve(result) : reject(new Error('The resized image could not be exported.')),
      'image/webp', 0.90);
  });
  return { blob, originalWidth: img.naturalWidth, originalHeight: img.naturalHeight };
}

const PLACEMENTS = {
  sidebar: 'Sidebar',
  header: 'Website header',
  article_top: 'Top of article',
  article_middle: 'Within article',
  article_bottom: 'Bottom of article',
  header_top: 'Above breaking news (legacy)',
  header_bottom: 'Below breaking news (legacy)',
  article: 'Inside article (legacy)'
};

const DISPLAY_STYLES = {
  static: 'Static',
  overlay: 'Floating overlay',
  banner: 'Banner (legacy)'
};


const EMPTY_FORM = {
  title: '',
  media_type: 'image',
  media_url: '',
  link_url: '',
  placement: 'sidebar',
  display_style: 'static',
  start_date: '',
  end_date: ''
};

const FILTER_TABS = [
  { key: 'all', label: 'All' },
  { key: 'active', label: 'Active' },
  { key: 'scheduled', label: 'Scheduled' },
  { key: 'paused', label: 'Paused' },
  { key: 'expired', label: 'Expired' }
];

const STATUS_CLASS = {
  active: 'admin-status-active',
  paused: 'admin-status-paused',
  scheduled: 'admin-status-pending',
  expired: 'admin-status-rejected'
};

function todayString() {
  const d = new Date();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${month}-${day}`;
}

function dateOnly(value) {
  if (!value) return '';
  return String(value).slice(0, 10);
}

function dateTimeForDatabase(value, endOfDay = false) {
  if (!value) return null;

  // Store calendar dates in UTC so they remain the same date in every timezone.
  const timestamp = endOfDay
    ? `${value}T23:59:59.999Z`
    : `${value}T00:00:00.000Z`;
  const date = new Date(timestamp);

  if (Number.isNaN(date.getTime()) || date.toISOString() !== timestamp) {
    throw new Error('Please enter a valid campaign date.');
  }

  return timestamp;
}

function campaignMediaUrl(ad) {
  if (!ad) return '';
  return ad.media_url || ad.image_url || ad.video_url || '';
}

function normalizeCampaignMedia(mediaType, mediaUrl) {
  const url = (mediaUrl || '').trim();
  return {
    media_type: mediaType === 'video' ? 'video' : 'image',
    media_url: url || null,
    image_url: mediaType === 'video' ? null : (url || null),
    video_url: mediaType === 'video' ? (url || null) : null
  };
}

function campaignStatus(ad, today) {
  if (!ad.is_active) return 'paused';

  const startDate = dateOnly(ad.start_date);
  const endDate = dateOnly(ad.end_date);

  if (startDate && today < startDate) return 'scheduled';
  if (endDate && today > endDate) return 'expired';

  return 'active';
}

function validHttpsUrl(value, optional = false) {
  if (!value && optional) return true;
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

const formatNumber = value => Number(value || 0).toLocaleString();

function ctr(ad) {
  const impressions = Number(ad.impressions || 0);
  const clicks = Number(ad.clicks || 0);
  if (!impressions) return '0.00%';
  return `${((clicks / impressions) * 100).toFixed(2)}%`;
}

// Show why media is missing instead of silently rendering an empty thumbnail.
function MediaThumb({ type, url, className }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [url]);

  const safeUrl = typeof url === 'string' ? url.trim() : '';

  if (!safeUrl || failed) {
    return (
      <div
        className={`adm-ad-thumb adm-ad-thumb-empty ${className || ''}`}
        title={!safeUrl ? 'No media URL is stored for this campaign.' : 'The media URL did not load. Check that it is a public direct image or video URL.'}
      >
        <span>{!safeUrl ? 'No media URL' : 'Image not loading'}</span>
        {failed && validHttpsUrl(safeUrl) && (
          <a href={safeUrl} target="_blank" rel="noopener noreferrer" onClick={event => event.stopPropagation()}>
            Check link
          </a>
        )}
      </div>
    );
  }

  if (type === 'video') {
    return (
      <video
        className={`adm-ad-thumb ${className || ''}`}
        src={safeUrl}
        muted
        playsInline
        preload="metadata"
        onError={() => setFailed(true)}
      />
    );
  }

  return (
    <img
      className={`adm-ad-thumb ${className || ''}`}
      src={safeUrl}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}

// Historical advertising analytics from timestamped events; never read raw event IDs.
// Dates are interpreted as Africa/Nairobi calendar days by the database RPC.
function nairobiToday() {
  const pieces = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date());
  const find = type => pieces.find(piece => piece.type === type)?.value;
  return `${find('year')}-${find('month')}-${find('day')}`;
}

function addCalendarDays(dateString, delta) {
  const [year, month, day] = dateString.split('-').map(Number);
  const time = new Date(Date.UTC(year, month - 1, day + delta));
  return time.toISOString().slice(0, 10);
}

function daysInclusive(start, end) {
  if (!start || !end) return 0;
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000) + 1;
}

function formatAdNumber(value) {
  return Number(value || 0).toLocaleString();
}

function formatAdCtr(clicks, impressions) {
  return impressions ? `${(100 * clicks / impressions).toFixed(2)}%` : '0.00%';
}

function AdTrendChart({ daily, metric, title }) {
  const max = Math.max(1, ...daily.map(item => Number(item[metric] || 0)));
  const width = 720;
  const height = 185;
  const left = 40;
  const right = 14;
  const top = 16;
  const bottom = 34;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const x = index => left + (daily.length < 2 ? plotW / 2 : (index / (daily.length - 1)) * plotW);
  const y = amount => top + plotH * (1 - Number(amount || 0) / max);
  const points = daily.map((item, index) => `${x(index).toFixed(1)},${y(item[metric]).toFixed(1)}`).join(' ');
  const shade = metric === 'impressions' ? '#6550d9' : '#138bb3';
  const total = daily.reduce((sum, item) => sum + Number(item[metric] || 0), 0);
  const allImpressions = daily.reduce((sum, item) => sum + Number(item.impressions || 0), 0);
  const allClicks = daily.reduce((sum, item) => sum + Number(item.clicks || 0), 0);
  const labelTotal = metric === 'ctr' ? formatAdCtr(allClicks, allImpressions) : `${formatAdNumber(total)} total`;
  return (
    <div className="ad-analytics-chart">
      <div className="ad-analytics-chart-heading">
        <strong>{title}</strong>
        <span>{labelTotal}</span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${title} trend, ${daily.length} calendar days`} preserveAspectRatio="xMidYMid meet">
        {[0, 0.5, 1].map(p => (
          <g key={p}>
            <line x1={left} x2={width - right} y1={top + p * plotH} y2={top + p * plotH} stroke="#e5eaf3" />
            <text x={left - 6} y={top + p * plotH + 3} fill="#758198" fontSize="10" textAnchor="end">
              {metric === 'ctr' ? `${Math.round(max * (1 - p))}%` : formatAdNumber(Math.round(max * (1 - p)))}
            </text>
          </g>
        ))}
        {daily.length > 1 && <polyline points={points} fill="none" stroke={shade} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
        {daily.length === 1 && <circle cx={x(0)} cy={y(daily[0][metric])} r="4" fill={shade} />}
        {daily.length > 0 && (
          <>
            <text x={left} y={height - 8} fontSize="10" fill="#758198">{daily[0].date}</text>
            <text x={width - right} y={height - 8} textAnchor="end" fontSize="10" fill="#758198">{daily[daily.length - 1].date}</text>
          </>
        )}
      </svg>
    </div>
  );
}

function AdPerformanceAnalytics({ ads }) {
  const [preset, setPreset] = useState('30');
  const [toDate, setToDate] = useState(nairobiToday);
  const [fromDate, setFromDate] = useState(() => addCalendarDays(nairobiToday(), -29));
  const [selectedId, setSelectedId] = useState('all');
  const [report, setReport] = useState(null);
  const [reportError, setReportError] = useState('');
  const [reportLoading, setReportLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [sortMetric, setSortMetric] = useState('impressions');
  const invalidRange = !fromDate || !toDate || daysInclusive(fromDate, toDate) < 1 || daysInclusive(fromDate, toDate) > 366;

  function choosePreset(value) {
    setPreset(value);
    if (value === 'custom') return;
    const now = nairobiToday();
    setToDate(now);
    setFromDate(addCalendarDays(now, -(Number(value) - 1)));
  }

  useEffect(() => {
    if (invalidRange) {
      setReport(null);
      setReportLoading(false);
      setReportError('Select a valid reporting period of 1–366 days.');
      return undefined;
    }
    let cancelled = false;
    setReportLoading(true);
    setReportError('');
    supabase.rpc('newsroom_ad_performance', {
      p_start_date: fromDate,
      p_end_date: toDate,
      p_ad_id: selectedId === 'all' ? null : selectedId
    }).then(({ data, error }) => {
      if (cancelled) return;
      if (error) {
        setReport(null);
        setReportError(error.code === 'PGRST202'
          ? 'Analytics function not installed yet. Run sql/01_admin_ad_analytics.sql in Supabase SQL Editor.'
          : `Analytics could not load: ${error.message}`);
      } else {
        setReport(data);
      }
    }).catch(error => {
      if (!cancelled) { setReport(null); setReportError(`Analytics request failed: ${error.message}`); }
    }).finally(() => { if (!cancelled) setReportLoading(false); });
    return () => { cancelled = true; };
  }, [fromDate, toDate, selectedId, reload, ads, invalidRange]);

  const daily = useMemo(() => {
    if (!report || invalidRange) return [];
    const values = new Map((report.daily || []).map(row => [row.date, row]));
    const count = daysInclusive(fromDate, toDate);
    return Array.from({ length: count }, (_, index) => {
      const date = addCalendarDays(fromDate, index);
      const row = values.get(date) || {};
      const impressions = Number(row.impressions || 0);
      const clicks = Number(row.clicks || 0);
      return { date, impressions, clicks, ctr: impressions ? (100 * clicks / impressions) : 0 }; 
    });
  }, [report, fromDate, toDate, invalidRange]);
  const impressions = Number(report?.summary?.impressions || 0);
  const clicks = Number(report?.summary?.clicks || 0);
  const metricValue = ad => sortMetric === 'ctr'
    ? (Number(ad.impressions || 0) ? (100 * Number(ad.clicks || 0) / Number(ad.impressions || 0)) : 0)
    : Number(ad[sortMetric] || 0);
  const campaigns = useMemo(() => [...(report?.campaigns || [])].sort((a, b) => {
    const amount = item => sortMetric === 'ctr'
      ? (Number(item.impressions || 0) ? (100 * Number(item.clicks || 0) / Number(item.impressions || 0)) : 0)
      : Number(item[sortMetric] || 0);
    return amount(b) - amount(a);
  }), [report, sortMetric]);
  const leader = Math.max(1, ...campaigns.map(metricValue));

  function downloadReport() {
    if (!report) return;
    const header = ['Campaign ID', 'Campaign', 'Placement', 'Active', 'Impressions', 'Clicks', 'CTR', 'From', 'To'];
    const quote = value => {
      const v = String(value ?? '');
      const protectedValue = /^[\s]*[=+\-@]/.test(v) ? `'${v}` : v;
      return `"${protectedValue.replace(/"/g, '""')}"`;
    };
    const rows = (report.campaigns || []).map(ad => [
      ad.id, ad.title, ad.placement, ad.is_active ? 'Yes' : 'No',
      ad.impressions, ad.clicks, formatAdCtr(Number(ad.clicks || 0), Number(ad.impressions || 0)), fromDate, toDate
    ]);
    const csv = [header, ...rows].map(cells => cells.map(quote).join(',')).join('\r\n');
    const link = document.createElement('a');
    const url = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }));
    link.href = url;
    link.download = `ad-performance-${fromDate}-to-${toDate}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <section className="admin-panel ad-analytics" aria-label="Advertising performance analytics">
      <style>{`
        .ad-analytics{margin:22px 0;min-width:0}
        .ad-analytics *, .ad-analytics *::before, .ad-analytics *::after{box-sizing:border-box}
        .ad-analytics-heading{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;margin-bottom:16px}
        .ad-analytics-heading h3{font-size:19px;color:#1e2a43;margin:0 0 4px}
        .ad-analytics-heading p{font-size:12px;color:#68758d;margin:0}
        .ad-analytics-controls{display:flex;align-items:end;gap:10px;flex-wrap:wrap;margin-bottom:18px}
        .ad-analytics-controls label{display:grid;gap:4px;min-width:135px;font-size:11px;color:#53617a;font-weight:700}
        .ad-analytics-controls select,.ad-analytics-controls input{height:36px;min-width:0;width:100%;border:1px solid #d7deeb;border-radius:7px;padding:5px 9px;background:white;color:#26364e;font-size:12px}
        .ad-analytics-controls .ad-analytics-campaign-picker{min-width:190px;max-width:280px;flex:1}
        .ad-analytics-buttons{display:flex;gap:7px;align-items:center;flex-wrap:wrap}
        .ad-analytics-buttons button{border-radius:7px;border:1px solid #d8deed;background:white;color:#34425c;font-size:12px;font-weight:700;padding:8px 11px;cursor:pointer}
        .ad-analytics-buttons button:disabled{opacity:.6;cursor:default}
        .ad-analytics-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:17px}
        .ad-analytics-kpi{border:1px solid #e4e8f0;border-radius:9px;padding:14px;background:#f8faff;min-width:0}
        .ad-analytics-kpi small{display:block;color:#627089;font-size:11px;margin-bottom:5px}
        .ad-analytics-kpi strong{display:block;font-size:22px;font-weight:800;color:#1f2d49;line-height:1.2}
        .ad-analytics-charts{display:grid;grid-template-columns:repeat(auto-fit,minmax(270px,1fr));gap:14px;margin-bottom:16px}
        .ad-analytics-chart{border:1px solid #e4e8f0;border-radius:9px;padding:13px;min-width:0;background:white}
        .ad-analytics-chart svg{width:100%;height:auto;display:block;overflow:visible}
        .ad-analytics-chart-heading{display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap;font-size:12px;color:#2b3852}
        .ad-analytics-chart-heading span{color:#63718a;font-size:11px}
        .ad-analytics-table-wrap{overflow-x:auto;border:1px solid #e3e8f2;border-radius:8px}
        .ad-analytics-table{width:100%;border-collapse:collapse;font-size:12px;color:#2c3950;white-space:nowrap}
        .ad-analytics-table th{background:#f3f6fb;padding:11px;text-align:left;font-size:11px}
        .ad-analytics-table td{padding:10px;border-top:1px solid #e8ecf4}
        .ad-analytics-table .ad-title{max-width:210px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:650}
        .ad-analytics-bar{height:7px;max-width:160px;min-width:60px;background:#eef0fb;border-radius:9px;overflow:hidden;margin-top:4px}
        .ad-analytics-bar span{display:block;height:100%;background:#6751db;border-radius:9px}
        .ad-analytics-note{font-size:11px;color:#738096;line-height:1.5;margin:10px 0 0}
        .ad-analytics-message{margin:8px 0;padding:13px;border-radius:8px;font-size:12px;background:#f4f6fb;color:#55657b}
        .ad-analytics-message.error{background:#fff1f0;color:#9d2630}
        @media(max-width:680px){.ad-analytics-controls label{min-width:125px;flex:1}.ad-analytics-chart{padding:8px}.ad-analytics-kpi strong{font-size:19px}}
      `}</style>
      <div className="ad-analytics-heading">
        <div>
          <h3>Advertising performance analytics</h3>
          <p>Verified impression and click events, grouped by Nairobi calendar day.</p>
        </div>
        <div className="ad-analytics-buttons">
          <button type="button" onClick={() => setReload(value => value + 1)} disabled={reportLoading}>Refresh report</button>
          <button type="button" onClick={downloadReport} disabled={!report || reportLoading}>Download CSV</button>
        </div>
      </div>
      <div className="ad-analytics-controls">
        <label>Reporting period
          <select value={preset} onChange={event => choosePreset(event.target.value)}>
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            <option value="90">Last 90 days</option>
            <option value="custom">Custom dates</option>
          </select>
        </label>
        <label>From
          <input type="date" value={fromDate} onChange={event => { setFromDate(event.target.value); setPreset('custom'); }} />
        </label>
        <label>To
          <input type="date" value={toDate} onChange={event => { setToDate(event.target.value); setPreset('custom'); }} />
        </label>
        <label className="ad-analytics-campaign-picker">Campaign
          <select value={selectedId} onChange={event => setSelectedId(event.target.value)}>
            <option value="all">All campaigns</option>
            {ads.map(ad => <option key={ad.id} value={ad.id}>{ad.title || 'Untitled'} ({String(ad.id).slice(0, 8)})</option>)}
          </select>
        </label>
      </div>
      {reportError && <div className="ad-analytics-message error" role="alert">{reportError}</div>}
      {reportLoading && <div className="ad-analytics-message" role="status">Loading verified performance data…</div>}
      {!reportLoading && report && !reportError && (
        <>
          <div className="ad-analytics-kpis">
            <div className="ad-analytics-kpi"><small>Period impressions</small><strong>{formatAdNumber(impressions)}</strong></div>
            <div className="ad-analytics-kpi"><small>Period clicks</small><strong>{formatAdNumber(clicks)}</strong></div>
            <div className="ad-analytics-kpi"><small>Period CTR</small><strong>{formatAdCtr(clicks, impressions)}</strong></div>
            <div className="ad-analytics-kpi"><small>Campaigns in view</small><strong>{formatAdNumber(report.summary?.campaigns)}</strong></div>
          </div>
          <div className="ad-analytics-charts">
            <AdTrendChart daily={daily} metric="impressions" title="Daily impressions" />
            <AdTrendChart daily={daily} metric="clicks" title="Daily clicks" />
            <AdTrendChart daily={daily} metric="ctr" title="Daily CTR" />
          </div>
          <div className="ad-analytics-heading">
            <div><h3 style={{ fontSize: 15 }}>Campaign comparison</h3><p>Within the selected date range</p></div>
            <div className="ad-analytics-buttons">
              <button type="button" aria-pressed={sortMetric === 'impressions'} onClick={() => setSortMetric('impressions')} style={sortMetric === 'impressions' ? { background: '#edeaff', borderColor: '#b8abf5' } : {}}>Sort by views</button>
              <button type="button" aria-pressed={sortMetric === 'clicks'} onClick={() => setSortMetric('clicks')} style={sortMetric === 'clicks' ? { background: '#edeaff', borderColor: '#b8abf5' } : {}}>Sort by clicks</button>
              <button type="button" aria-pressed={sortMetric === 'ctr'} onClick={() => setSortMetric('ctr')} style={sortMetric === 'ctr' ? { background: '#edeaff', borderColor: '#b8abf5' } : {}}>Sort by CTR</button>
            </div>
          </div>
          <div className="ad-analytics-table-wrap">
            <table className="ad-analytics-table">
              <thead><tr><th>Campaign</th><th>Placement</th><th>Impressions</th><th>Clicks</th><th>CTR</th><th>{sortMetric === 'impressions' ? 'Views' : sortMetric === 'clicks' ? 'Clicks' : 'CTR'} comparison</th></tr></thead>
              <tbody>
                {campaigns.map(ad => (
                  <tr key={ad.id}>
                    <td className="ad-title" title={ad.title || ''}>{ad.title || 'Untitled campaign'}</td>
                    <td>{ad.placement || '—'}</td>
                    <td>{formatAdNumber(ad.impressions)}</td>
                    <td>{formatAdNumber(ad.clicks)}</td>
                    <td>{formatAdCtr(Number(ad.clicks || 0), Number(ad.impressions || 0))}</td>
                    <td><div className="ad-analytics-bar"><span style={{ width: `${100 * metricValue(ad) / leader}%` }} /></div></td>
                  </tr>
                ))}
                {campaigns.length === 0 && <tr><td colSpan={6}>No campaigns found.</td></tr>}
              </tbody>
            </table>
          </div>
          <p className="ad-analytics-note">
            Reports come from recorded ad events, not estimated data. An administrator's “Reset stats” button resets counters on the ads table, but does not erase past event records. Historical reports may therefore differ from the all-time counters above. Deleted campaigns and their events are removed by the existing database cascade. Events from before tracking was installed are not available.
          </p>
        </>
      )}
    </section>
  );
}

export default function AdvertisingManager() {
  const [ads, setAds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [togglingId, setTogglingId] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [pendingFile, setPendingFile] = useState(null);
  const [preparedImage, setPreparedImage] = useState(null);
  const [preparing, setPreparing] = useState(false);
  const [backgroundStyle, setBackgroundStyle] = useState('blur');
  const previewUrls = useRef({ original: null, prepared: null });
  const [notice, setNotice] = useState({ text: '', type: 'success' });
  const [form, setForm] = useState(EMPTY_FORM);
  const [editingId, setEditingId] = useState(null);
  const [filter, setFilter] = useState('all');
  const [placementFilter, setPlacementFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [confirmation, setConfirmation] = useState(null);
  const [currentAction, setCurrentAction] = useState(null);

  const formRef = useRef(null);
  const fileInputRef = useRef(null);

  const today = todayString();

  const imageTarget = imageTargetFor(form.placement, form.display_style);

  function releasePreviewUrl(which) {
    const oldUrl = previewUrls.current[which];
    if (oldUrl) URL.revokeObjectURL(oldUrl);
    previewUrls.current[which] = null;
  }

  function discardPendingFile() {
    setPendingFile(null);
    setPreparedImage(null);
    setPreparing(false);
    releasePreviewUrl('original');
    releasePreviewUrl('prepared');
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  useEffect(() => () => {
    if (previewUrls.current.original) URL.revokeObjectURL(previewUrls.current.original);
    if (previewUrls.current.prepared) URL.revokeObjectURL(previewUrls.current.prepared);
  }, []);

  // Rebuild the preview when the chosen placement or display style changes.
  // Nothing is uploaded until the administrator accepts the result.
  useEffect(() => {
    if (!pendingFile || pendingFile.type !== 'image') {
      setPreparing(false);
      return undefined;
    }
    let cancelled = false;
    setPreparing(true);
    setPreparedImage(null);

    prepareAdvertImage(pendingFile.file, imageTarget, backgroundStyle)
      .then(result => {
        if (cancelled) return;
        releasePreviewUrl('prepared');
        const url = URL.createObjectURL(result.blob);
        previewUrls.current.prepared = url;
        setPreparedImage({
          ...result,
          previewUrl: url,
          target: imageTarget,
          backgroundStyle
        });
      })
      .catch(error => {
        if (!cancelled) notify(`Could not resize image: ${error.message}`, 'error');
      })
      .finally(() => { if (!cancelled) setPreparing(false); });

    return () => { cancelled = true; };
  }, [pendingFile, form.placement, form.display_style, backgroundStyle]);

  const notify = useCallback((text, type = 'success') => {
    setNotice({ text, type });
  }, []);

  // Auto-dismiss success notices
  useEffect(() => {
    if (!notice.text || notice.type === 'error') return undefined;
    const timer = setTimeout(() => setNotice({ text: '', type: 'success' }), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  // LOAD CAMPAIGNS
  const loadAds = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('ads')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) throw error;
      setAds(data || []);
    } catch (error) {
      console.error('Load campaigns error:', error);
      notify(`Loading failed: ${error.message}`, 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    loadAds();
  }, [loadAds]);

  // DERIVED DATA
  const stats = useMemo(() => {
    const counts = { active: 0, paused: 0, scheduled: 0, expired: 0 };
    let impressions = 0;
    let clicks = 0;

    ads.forEach(ad => {
      counts[campaignStatus(ad, today)] += 1;
      impressions += Number(ad.impressions || 0);
      clicks += Number(ad.clicks || 0);
    });

    return {
      total: ads.length,
      ...counts,
      impressions,
      clicks,
      ctr: impressions ? `${((clicks / impressions) * 100).toFixed(2)}%` : '0.00%'
    };
  }, [ads, today]);

  const filteredAds = useMemo(() => {
    const query = search.trim().toLowerCase();

    return ads.filter(ad => {
      if (filter !== 'all' && campaignStatus(ad, today) !== filter) return false;
      if (placementFilter !== 'all' && ad.placement !== placementFilter) return false;
      if (query) {
        const haystack = `${ad.title || ''} ${ad.link_url || ''} ${campaignMediaUrl(ad)}`.toLowerCase();
        if (!haystack.includes(query)) return false;
      }
      return true;
    });
  }, [ads, filter, placementFilter, search, today]);

  const tabCount = key => (key === 'all' ? stats.total : stats[key] || 0);

  // FORM HELPERS
  const updateField = (field, value) => {
    setForm(current => ({ ...current, [field]: value }));
  };

  function resetForm() {
    discardPendingFile();
    setForm(EMPTY_FORM);
    setEditingId(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  // Load the selected campaign into the controlled form.
  function startEdit(ad) {
    if (busy || togglingId) return;

    if (!ad?.id) {
      notify('Cannot edit this campaign because its database ID is missing.', 'error');
      return;
    }

    try {
      const mediaType = ad.media_type || (ad.video_url ? 'video' : 'image');

      discardPendingFile();
      setEditingId(ad.id);
      setForm({
        title: ad.title || '',
        media_type: mediaType,
        media_url: campaignMediaUrl(ad),
        link_url: ad.link_url || '',
        placement: ad.placement || 'sidebar',
        display_style: ad.display_style || 'static',
        start_date: dateOnly(ad.start_date),
        end_date: dateOnly(ad.end_date)
      });

      if (fileInputRef.current) fileInputRef.current.value = '';
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      notify(`Editing campaign: ${ad.title || 'Untitled campaign'}`);
    } catch (error) {
      console.error('Failed to load campaign for editing:', error);
      notify('Could not load campaign details. Please try again.', 'error');
    }
  }

  function validateForm() {
    if (pendingFile) return 'Please upload the prepared media or discard the preview before saving.';
    const title = form.title.trim();
    const mediaUrl = form.media_url.trim();
    const linkUrl = form.link_url.trim();

    if (!title) return 'Campaign name is required.';
    // Existing campaigns may have no media URL. Allow title/placement/date edits
    // without forcing administrators to upload a banner first.
    if (!editingId && !mediaUrl) {
      return 'A banner image or video URL is required when creating a campaign.';
    }
    if (mediaUrl && !validHttpsUrl(mediaUrl)) {
      return 'Enter a valid HTTPS media URL or upload a media file.';
    }
    if (!validHttpsUrl(linkUrl, true)) {
      return 'Enter a valid HTTPS destination URL, or leave it blank.';
    }
    if (form.start_date && Number.isNaN(Date.parse(`${form.start_date}T00:00:00.000Z`))) {
      return 'Please enter a valid start date.';
    }
    if (form.end_date && Number.isNaN(Date.parse(`${form.end_date}T00:00:00.000Z`))) {
      return 'Please enter a valid end date.';
    }
    if (form.start_date && form.end_date && form.end_date < form.start_date) {
      return 'End date cannot be earlier than start date.';
    }

    return '';
  }

  // CHOOSE MEDIA FIRST: preview the image before performing any upload.
  function handleFileChange(event) {
    const file = event.target.files?.[0];
    if (!file) return;

    const isImage = ['image/jpeg', 'image/png', 'image/webp'].includes(file.type);
    const isVideo = file.type.startsWith('video/');
    if (!isImage && !isVideo) {
      notify('Use JPG, PNG or WebP images, or a video file. Animated GIF/SVG cannot be safely converted.', 'error');
      event.target.value = '';
      return;
    }
    const limitMb = isVideo ? MAX_VIDEO_MB : MAX_IMAGE_MB;
    if (file.size > limitMb * 1024 * 1024) {
      notify(`${isVideo ? 'Videos' : 'Images'} must be ${limitMb}MB or smaller.`, 'error');
      event.target.value = '';
      return;
    }
    releasePreviewUrl('original');
    releasePreviewUrl('prepared');
    setPreparedImage(null);
    const url = URL.createObjectURL(file);
    previewUrls.current.original = url;
    setPendingFile({ file, type: isVideo ? 'video' : 'image', previewUrl: url });
    event.target.value = '';
    notify(isVideo
      ? 'Video ready for preview. Videos are fitted without stretching; this does not re-encode the video.'
      : 'Image selected. Review the automatically resized preview, then upload it.');
  }

  // UPLOAD THE APPROVED VERSION TO THE EXISTING PUBLIC SUPABASE STORAGE BUCKET.
  async function handleUploadPrepared() {
    if (!pendingFile || uploading || busy || preparing) return;
    if (pendingFile.type === 'image' && !preparedImage) {
      notify('Image preview is not ready. Try choosing the image again.', 'error');
      return;
    }
    const source = pendingFile;
    setUploading(true);
    try {
      const isVideo = source.type === 'video';
      const file = isVideo
        ? source.file
        : new File(
            [preparedImage.blob],
            `${source.file.name.replace(/\.[^.]+$/, '').replace(/[^a-z0-9_-]/gi, '-')}-${preparedImage.target.width}x${preparedImage.target.height}.webp`,
            { type: 'image/webp' }
          );
      if (file.size > (isVideo ? MAX_VIDEO_MB : MAX_IMAGE_MB) * 1024 * 1024) {
        throw new Error('Prepared media is too large. Choose a smaller source file.');
      }
      const extension = (file.name.split('.').pop() || (isVideo ? 'mp4' : 'webp'))
        .toLowerCase().replace(/[^a-z0-9]/g, '');
      const path = `campaigns/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extension}`;
      const { error } = await supabase.storage.from(MEDIA_BUCKET).upload(path, file, {
        cacheControl: '3600', upsert: false, contentType: file.type
      });
      if (error) throw error;
      const { data } = supabase.storage.from(MEDIA_BUCKET).getPublicUrl(path);
      if (!data?.publicUrl) throw new Error('Supabase did not return a public media URL.');

      setForm(current => ({
        ...current,
        media_type: isVideo ? 'video' : 'image',
        media_url: data.publicUrl
      }));
      discardPendingFile();
      notify(isVideo
        ? 'Video uploaded. Save the campaign to apply it.'
        : `Optimized ${file.name} (${bytesLabel(file.size)}) uploaded. Save the campaign to apply it.`);
    } catch (error) {
      console.error('Upload error:', error);
      notify(`Upload failed: ${error?.message || 'Unknown error'}. Confirm the public "${MEDIA_BUCKET}" bucket allows admin uploads.`, 'error');
    } finally {
      setUploading(false);
    }
  }

  // This version must not use PATCH/DELETE for the ads table.
  // This source marker helps distinguish it from older inline advertising pages.
  // ONE SECURE RPC ENDPOINT FOR EVERY WRITE ACTION.
  // Unlike the earlier version, this component NEVER calls REST PATCH/DELETE
  // directly. Run Newsroom_Advertising_Setup.sql first to install this RPC.
  async function adminAction(action, adId = null, payload = {}) {
    const { data: userResult, error: userError } = await supabase.auth.getUser();
    if (userError) throw userError;
    if (!userResult?.user) {
      throw new Error('Your admin session expired. Please sign in again.');
    }

    const { data, error } = await supabase.rpc('newsroom_manage_ad_campaign', {
      p_action: action,
      p_ad_id: adId,
      p_payload: payload
    });

    if (error) {
      if (error.code === 'PGRST202' || /Could not find the function/i.test(error.message || '')) {
        throw new Error('Advertising API is not installed. Run Newsroom_Advertising_Setup.sql in Supabase SQL Editor first.');
      }
      throw error;
    }
    if (!data || typeof data !== 'object') {
      throw new Error('The advertising API returned an empty result.');
    }
    return data;
  }

  // Immediately reload after every mutation: persistence is the source of truth.
  // A failed refresh is distinguished from a failed save.
  async function reloadAfterSave() {
    const { data, error } = await supabase
      .from('ads')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw new Error(`Changes may be saved, but refreshing the list failed: ${error.message}`);
    const rows = data || [];
    setAds(rows);
    return rows;
  }

  function reportWriteError(label, error) {
    console.error(`Advertising ${label} error:`, error);
    const detail = error?.message || 'Unexpected error';
    const code = error?.code ? ` (${error.code})` : '';
    if (/Failed to fetch|NetworkError|Load failed/i.test(detail)) {
      notify(`${label} could not reach the Supabase RPC. Check the failed /rest/v1/rpc/newsroom_manage_ad_campaign request in Network. ${detail}`, 'error');
    } else {
      notify(`${label} failed: ${detail}${code}`, 'error');
    }
  }

  // CREATE / EDIT
  async function saveCampaign(event) {
    event.preventDefault();
    if (busy || togglingId || uploading || preparing) return;
    const problem = validateForm();
    if (problem) return notify(problem, 'error');

    setBusy(true);
    setCurrentAction({ id: editingId, label: editingId ? 'Saving changes' : 'Creating campaign' });
    try {
      const mediaType = form.media_type === 'video' ? 'video' : 'image';
      const payload = {
        title: form.title.trim(),
        ...normalizeCampaignMedia(mediaType, form.media_url),
        link_url: form.link_url.trim() || null,
        placement: form.placement || 'sidebar',
        display_style: form.display_style || 'static',
        start_date: dateTimeForDatabase(form.start_date),
        end_date: dateTimeForDatabase(form.end_date, true)
      };
      const action = editingId ? 'update' : 'create';
      const saved = await adminAction(action, editingId, payload);
      if (!saved.id) throw new Error('No saved campaign ID was returned.');
      // Preserve the UI until the server confirms the change.
      const rows = await reloadAfterSave();
      const actual = rows.find(item => item.id === saved.id);
      if (!actual || actual.title !== payload.title) {
        throw new Error('Read-back did not confirm the updated campaign title.');
      }
      resetForm();
      notify(action === 'update' ? 'Campaign changes saved and verified.' : 'Campaign created and verified.');
    } catch (error) {
      reportWriteError('Save campaign', error);
    } finally {
      setBusy(false);
      setCurrentAction(null);
    }
  }

  // ACTIVATE / PAUSE
  async function toggleCampaign(ad) {
    if (busy || togglingId || !ad?.id) return;
    const action = ad.is_active ? 'pause' : 'activate';
    const expected = action === 'activate';
    setTogglingId(ad.id);
    setCurrentAction({ id: ad.id, label: expected ? 'Activating campaign' : 'Pausing campaign' });
    try {
      const saved = await adminAction(action, ad.id);
      if (Boolean(saved.is_active) !== expected) {
        throw new Error('Server did not confirm the requested active status.');
      }
      const rows = await reloadAfterSave();
      const actual = rows.find(item => item.id === ad.id);
      if (!actual || Boolean(actual.is_active) !== expected) {
        throw new Error('Database read-back did not confirm the active status.');
      }
      notify(expected ? 'Campaign activated and verified.' : 'Campaign paused and verified.');
    } catch (error) {
      reportWriteError(action, error);
    } finally {
      setTogglingId(null);
      setCurrentAction(null);
    }
  }

  // DUPLICATE: copied campaign is paused with zeroed statistics.
  async function duplicateCampaign(ad) {
    if (busy || togglingId || !ad?.id) return;
    setBusy(true);
    setCurrentAction({ id: ad.id, label: 'Duplicating campaign' });
    try {
      const saved = await adminAction('duplicate', ad.id);
      if (!saved.id || saved.id === ad.id || saved.is_active) {
        throw new Error('Server did not confirm a new paused campaign.');
      }
      const rows = await reloadAfterSave();
      if (!rows.some(item => item.id === saved.id)) {
        throw new Error('Duplicated campaign was not visible on reload.');
      }
      notify('Campaign duplicated as paused.');
    } catch (error) {
      reportWriteError('Duplicate', error);
    } finally {
      setBusy(false);
      setCurrentAction(null);
    }
  }

  // RESET PERFORMANCE STATISTICS
  function resetStats(ad) {
    if (busy || togglingId || !ad?.id) return;
    setConfirmation({ type: 'reset', id: ad.id, title: ad.title || 'Untitled campaign' });
  }

  async function executeResetStats(ad) {
    setBusy(true);
    setCurrentAction({ id: ad.id, label: 'Resetting statistics' });
    try {
      const saved = await adminAction('reset', ad.id);
      if (Number(saved.impressions) !== 0 || Number(saved.clicks) !== 0) {
        throw new Error('Server did not reset the statistics.');
      }
      const rows = await reloadAfterSave();
      const actual = rows.find(item => item.id === ad.id);
      if (!actual || Number(actual.impressions) !== 0 || Number(actual.clicks) !== 0) {
        throw new Error('The statistics read-back was not zero.');
      }
      notify('Statistics reset and verified.');
    } catch (error) {
      reportWriteError('Reset statistics', error);
    } finally {
      setBusy(false);
      setCurrentAction(null);
    }
  }

  // DELETE (destructive; never optimistically remove on a failed response).
  function deleteCampaign(ad) {
    if (busy || togglingId || !ad?.id) return;
    setConfirmation({ type: 'delete', id: ad.id, title: ad.title || 'Untitled campaign' });
  }

  async function executeDeleteCampaign(ad) {
    setBusy(true);
    setCurrentAction({ id: ad.id, label: 'Deleting campaign' });
    try {
      const result = await adminAction('delete', ad.id);
      if (!result.deleted || result.id !== ad.id) {
        throw new Error('Server did not confirm the deleted campaign ID.');
      }
      const rows = await reloadAfterSave();
      if (rows.some(item => item.id === ad.id)) {
        throw new Error('The deleted campaign is still visible in the database.');
      }
      if (editingId === ad.id) resetForm();
      notify('Campaign permanently deleted and verified.');
    } catch (error) {
      reportWriteError('Delete', error);
    } finally {
      setBusy(false);
      setCurrentAction(null);
    }
  }

  function confirmCampaignAction() {
    if (!confirmation || busy || togglingId) return;
    const selected = ads.find(item => item.id === confirmation.id);
    const actionType = confirmation.type;
    setConfirmation(null);
    if (!selected) {
      notify('The selected campaign is no longer present. Refresh and try again.', 'error');
      return;
    }
    if (actionType === 'reset') {
      void executeResetStats(selected);
    } else if (actionType === 'delete') {
      void executeDeleteCampaign(selected);
    }
  }

  // EXPORT CSV (respects current filters)
  function exportCsv() {
    if (!filteredAds.length) {
      notify('There are no campaigns to export.', 'error');
      return;
    }

    const escapeCell = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const header = [
      'Title', 'Type', 'Placement', 'Display style', 'Status',
      'Start date', 'End date', 'Impressions', 'Clicks', 'CTR',
      'Media URL', 'Destination URL'
    ];

    const rows = filteredAds.map(ad => [
      ad.title,
      ad.media_type,
      PLACEMENTS[ad.placement] || ad.placement,
      DISPLAY_STYLES[ad.display_style] || ad.display_style,
      campaignStatus(ad, today),
      ad.start_date,
      ad.end_date,
      ad.impressions || 0,
      ad.clicks || 0,
      ctr(ad),
      ad.media_url || ad.image_url,
      ad.link_url
    ]);

    const csv = [header, ...rows].map(row => row.map(escapeCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `ad-campaigns-${today}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  const isEditing = Boolean(editingId);

  return (
    <div className="adm-ad-root">
      {/* Small additions on top of the shared admin stylesheet */}
      <style>{`
        .adm-ad-thumb{display:block;width:84px;height:54px;flex:0 0 84px;border:1px solid var(--a-border);border-radius:8px;background:#f1f3f8;object-fit:contain}
        .adm-ad-thumb-empty{display:grid;place-items:center;color:#a0a8b7;font-size:9px;text-align:center}
        .adm-ad-preview{display:block;width:min(100%,360px);height:auto;flex:none;max-height:280px;margin-top:2px;border:1px solid var(--a-border);border-radius:10px;background:#f1f3f8;object-fit:contain}
        .adm-ad-preview.adm-ad-thumb-empty{height:120px}
        .adm-ad-cell{display:flex;align-items:center;gap:12px;min-width:240px}
        .adm-ad-cell-copy{display:flex;min-width:0;flex-direction:column;gap:4px}
        .adm-ad-cell-copy b{max-width:260px;overflow:hidden;color:#354057;font-size:11px;text-overflow:ellipsis;white-space:nowrap}
        .adm-ad-cell-copy small{color:#a0a8b7;font-size:9px;text-transform:uppercase;letter-spacing:.06em}
        .adm-ad-perf{display:flex;flex-direction:column;gap:3px;font-size:10px}
        .adm-ad-perf small{color:#a0a8b7;font-size:9px}
        .adm-ad-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:9px}
        .adm-ad-toolbar select{width:auto;min-width:150px}
        .adm-ad-hint{margin:2px 0 0;color:#929bad;font-size:10px;font-weight:450;line-height:1.5}
        .adm-ad-edit-banner{margin-bottom:16px;padding:10px 13px;border:1px solid #e6e1ff;border-radius:9px;color:#5a48cf;background:#f3f1ff;font-size:11px;font-weight:700}
        .adm-ad-thumb-empty{display:flex;flex-direction:column;justify-content:center;align-items:center;gap:4px;padding:4px;text-align:center;color:#9b4053;font-size:9px;line-height:1.1;overflow-wrap:anywhere}
        .adm-ad-thumb-empty a{color:#6253d3;text-decoration:underline;font-size:9px}
        .adm-ad-preview.adm-ad-thumb-empty{min-height:110px}
        .adm-ad-toolbar-note{margin:12px 0;padding:9px 12px;border-radius:8px;background:#f1efff;color:#5241be;font-size:12px;font-weight:700}
        .adm-ad-dialog-backdrop{position:fixed;inset:0;z-index:10001;background:rgba(15,23,42,.55);display:flex;justify-content:center;align-items:center;padding:16px}
        .adm-ad-dialog{max-width:460px;width:100%;padding:24px;border-radius:14px;background:white;box-shadow:0 25px 50px rgba(15,23,42,.22);color:#17233b}
        .adm-ad-dialog p{line-height:1.6;overflow-wrap:anywhere}
        .adm-ad-dialog-actions{display:flex;justify-content:flex-end;gap:12px;margin-top:24px;flex-wrap:wrap}
        .adm-ad-target-info{margin:0 0 10px;padding:12px 15px;background:#f4f7fd;border:1px solid #dfe7f5;border-radius:9px;font-size:12px;line-height:1.6;color:#374155}
        .adm-ad-target-info strong{color:#24324a}
        .adm-ad-sizing-options{display:flex;flex-wrap:wrap;gap:14px;align-items:center}
        .adm-ad-sizing-options label{display:flex;flex-direction:column;gap:5px;min-width:220px;font-size:12px}
        .adm-ad-sizing-options select{width:100%}
        .adm-ad-preview-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:16px;margin:4px 0 12px}
        .adm-ad-preview-card{min-width:0;background:#fff;border:1px solid #dce3ef;border-radius:10px;padding:14px}
        .adm-ad-preview-card h4{margin:0 0 8px;font-size:12px;color:#2b3850}
        .adm-ad-preview-card p{margin:8px 0 0;font-size:10px;line-height:1.5;color:#64748b}
        .adm-ad-comparison-media{display:flex;align-items:center;justify-content:center;width:100%;max-height:200px;background:#f1f4f8;border-radius:7px;overflow:hidden}
        .adm-ad-comparison-media img,.adm-ad-comparison-media video{display:block;max-width:100%;max-height:200px;object-fit:contain}
        .adm-ad-sized-frame{width:100%;overflow:hidden;border:1px solid #e0e6ee;border-radius:6px;background:#eef2f8}
        .adm-ad-sized-frame img,.adm-ad-sized-frame video{display:block;width:100%;height:100%;object-fit:contain}
        .adm-ad-preview-controls{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:6px 0 8px}
        .adm-ad-preview-note{font-size:11px;line-height:1.5;color:#596579;margin-top:4px}

      `}</style>


      <div className="admin-section-heading admin-page-heading">
        <div>
          <p className="admin-eyebrow">REVENUE WORKSPACE</p>
          <h2>Advertising management</h2>
          <p>Create, schedule, edit, pause and track your advertising campaigns.</p>
        </div>
        <button type="button" className="admin-button admin-light" onClick={loadAds} disabled={loading}>
          {loading ? 'Refreshing...' : 'Refresh'}
        </button>
      </div>

      {notice.text && (
        <div
          className={`admin-alert ${notice.type === 'error' ? 'admin-alert-error' : 'admin-alert-success'}`}
          role="status"
          style={{ position: 'fixed', bottom: 20, right: 20, maxWidth: 420, width: 'calc(100% - 40px)', zIndex: 10002, boxShadow: '0 10px 32px rgba(12,20,45,.18)' }}
        >
          <span>{notice.text}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setNotice({ text: '', type: 'success' })}>
            ×
          </button>
        </div>
      )}

      {currentAction && (
        <div className="adm-ad-toolbar-note" role="status" aria-live="polite">
          {currentAction.label}… Please finish this operation before starting another.
        </div>
      )}

      {confirmation && (
        <div className="adm-ad-dialog-backdrop" role="presentation">
          <div className="adm-ad-dialog" role="dialog" aria-modal="true" aria-labelledby="adm-confirm-title">
            <h3 id="adm-confirm-title">
              {confirmation.type === 'delete' ? 'Delete this campaign?' : 'Reset campaign statistics?'}
            </h3>
            <p><strong>{confirmation.title}</strong></p>
            <p>
              {confirmation.type === 'delete'
                ? 'This permanently removes the campaign from Supabase. This cannot be undone.'
                : 'This resets impressions and clicks to zero in Supabase.'}
            </p>
            <div className="adm-ad-dialog-actions">
              <button type="button" className="admin-button admin-light" onClick={() => setConfirmation(null)}>
                Cancel
              </button>
              <button type="button" className="admin-button admin-primary" onClick={confirmCampaignAction}>
                {confirmation.type === 'delete' ? 'Yes, delete campaign' : 'Yes, reset statistics'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STATS */}
      <div
        className="admin-stats-grid"
        style={{ marginTop: 0, gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}
      >
        <div className="admin-stat-card">
          <div className="admin-stat-top"><span>Total campaigns</span><span className="admin-stat-icon">▤</span></div>
          <strong>{formatNumber(stats.total)}</strong>
          <small>{stats.scheduled} scheduled · {stats.expired} expired</small>
        </div>
        <div className="admin-stat-card admin-stat-green">
          <div className="admin-stat-top"><span>Live now</span><span className="admin-stat-icon">●</span></div>
          <strong>{formatNumber(stats.active)}</strong>
          <small>{stats.paused} paused</small>
        </div>
        <div className="admin-stat-card admin-stat-blue">
          <div className="admin-stat-top"><span>Impressions</span><span className="admin-stat-icon">◉</span></div>
          <strong>{formatNumber(stats.impressions)}</strong>
          <small>Across all campaigns</small>
        </div>
        <div className="admin-stat-card admin-stat-amber">
          <div className="admin-stat-top"><span>Clicks</span><span className="admin-stat-icon">↗</span></div>
          <strong>{formatNumber(stats.clicks)}</strong>
          <small>Across all campaigns</small>
        </div>
        <div className="admin-stat-card admin-stat-rose">
          <div className="admin-stat-top"><span>Click-through rate</span><span className="admin-stat-icon">%</span></div>
          <strong>{stats.ctr}</strong>
          <small>Clicks ÷ impressions</small>
        </div>
      </div>

      {/* FORM */}
      <section className="admin-panel" ref={formRef}>
        <div className="admin-panel-heading">
          <div>
            <h3>{isEditing ? 'Edit campaign' : 'Create advertisement'}</h3>
            <p>
              {isEditing
                ? 'Update the details below, then save your changes.'
                : 'New campaigns go live immediately, within their schedule dates.'}
            </p>
          </div>
        </div>

        {isEditing && (
          <div className="adm-ad-edit-banner">
            Editing "{form.title || 'campaign'}". Performance stats and status are kept.
          </div>
        )}

        <form onSubmit={saveCampaign} noValidate>{/* Manual validation provides visible messages instead of silently blocking submit. */}
          <div className="admin-form-grid">
            <label className="admin-wide">
              Campaign name
              <input
                type="text"
                placeholder="e.g. Bingwa campaign"
                value={form.title ?? ''}
                onChange={e => updateField('title', e.target.value)}
                maxLength={120}
                required
              />
            </label>

            <label>
              Media type
              <select value={form.media_type ?? ''} onChange={e => updateField('media_type', e.target.value)}>
                <option value="image">Image banner</option>
                <option value="video">Video</option>
              </select>
            </label>

            <label>
              Placement
              <select value={form.placement ?? ''} onChange={e => updateField('placement', e.target.value)}>
                {Object.entries(PLACEMENTS).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </label>

            <label>
              Display style
              <select value={form.display_style ?? ''} onChange={e => updateField('display_style', e.target.value)}>
                {Object.entries(DISPLAY_STYLES).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </label>

            <div className="admin-wide adm-ad-target-info">
              <strong>{imageTarget.label} — {imageTarget.width} × {imageTarget.height} px</strong>
              <div>Uploaded images are fitted into this exact-size canvas without stretching or cutting off text/logos.</div>
              <div>Header ads use a long, slim horizontal canvas. On mobile, the website scales the banner down.</div>
            </div>
            {form.media_type !== 'video' && (
              <div className="admin-wide adm-ad-sizing-options">
                <label>
                  Background treatment for empty space
                  <select value={backgroundStyle} onChange={e => setBackgroundStyle(e.target.value)}>
                    <option value="blur">Extend image with soft background (recommended)</option>
                    <option value="solid">Neutral light background</option>
                  </select>
                </label>
              </div>
            )}

            <label>
              Upload file (optional)
              <input
                ref={fileInputRef}
                type="file"
                accept={form.media_type === 'video' ? 'video/*' : 'image/*'}
                onChange={handleFileChange}
                disabled={uploading || busy}
              />
              <span className="adm-ad-hint">
                {uploading ? 'Uploading...' : preparing ? 'Preparing resized image...' :
                  `Max ${form.media_type === 'video' ? MAX_VIDEO_MB : MAX_IMAGE_MB}MB. Choose placement first, then select a file for preview.`}
              </span>
            </label>

            {pendingFile && (
              <div className="admin-wide" aria-label="Advertisement resize preview">
                <h4 style={{ margin: '12px 0 8px', fontSize: 15 }}>Automatic resize preview</h4>
                <div className="adm-ad-preview-grid">
                  <div className="adm-ad-preview-card">
                    <h4>Original file</h4>
                    <div className="adm-ad-comparison-media">
                      {pendingFile.type === 'video'
                        ? <video src={pendingFile.previewUrl} controls muted playsInline preload="metadata" />
                        : <img src={pendingFile.previewUrl} alt="Original advertisement" />}
                    </div>
                    <p>{pendingFile.file.name} · {bytesLabel(pendingFile.file.size)}</p>
                  </div>
                  <div className="adm-ad-preview-card">
                    <h4>{pendingFile.type === 'video' ? 'Placement display preview' : 'Resized image — ready for upload'}</h4>
                    <div
                      className="adm-ad-sized-frame"
                      style={{ aspectRatio: `${imageTarget.width} / ${imageTarget.height}` }}
                    >
                      {pendingFile.type === 'video' ? (
                        <video src={pendingFile.previewUrl} controls muted playsInline preload="metadata" />
                      ) : preparedImage && !preparing ? (
                        <img src={preparedImage.previewUrl} alt="Advertisement resized for selected placement" />
                      ) : (
                        <div style={{ padding: 12, fontSize: 12 }} role="status">
                          {preparing ? 'Preparing preview…' : 'Preview unavailable. Try selecting the image again.'}
                        </div>
                      )}
                    </div>
                    <p>
                      {imageTarget.label}: {imageTarget.width} × {imageTarget.height}px
                      {preparedImage && pendingFile.type === 'image'
                        ? ` · Original: ${preparedImage.originalWidth} × ${preparedImage.originalHeight}px · Output: ${bytesLabel(preparedImage.blob.size)}`
                        : ''}
                    </p>
                  </div>
                </div>
                <div className="adm-ad-preview-controls">
                  <button type="button" className="admin-button admin-primary"
                    onClick={handleUploadPrepared}
                    disabled={uploading || busy || preparing || (pendingFile.type === 'image' && !preparedImage)}>
                    {uploading ? 'Uploading...' : pendingFile.type === 'video'
                      ? 'Upload video' : 'Use this resized image & upload'}
                  </button>
                  <button type="button" className="admin-button admin-light"
                    onClick={discardPendingFile} disabled={uploading || busy}>
                    Discard preview
                  </button>
                </div>
                <p className="adm-ad-preview-note">
                  {pendingFile.type === 'video'
                    ? 'Videos keep their original encoded file. The website fits video playback without distortion; it does not transcode or crop videos.'
                    : 'Only the accepted resized image is uploaded to Supabase Storage. The original artwork is not replaced. Changing placement before upload automatically updates this preview.'}
                </p>
              </div>
            )}

            <label className="admin-wide">
              {form.media_type === 'video' ? 'Video URL' : 'Banner image URL'}
              <input
                type="url"
                placeholder={form.media_type === 'video' ? 'https://example.com/ad.mp4' : 'https://example.com/banner.jpg'}
                value={form.media_url ?? ''}
                onChange={e => updateField('media_url', e.target.value)}
                required={!isEditing}
              />
            </label>

            <div className="admin-wide adm-ad-hint">
              Image not showing? Use a direct publicly accessible HTTPS image file (for example, a .jpg, .png or .webp URL), not a website/gallery page.
              You can also upload the file to the public Supabase <strong>ad-media</strong> bucket.
              Automatic image sizes: slim header 1240×125, sidebar 300×300, article 760×380, overlay 310×210. Uploads require preview approval; externally pasted URLs are displayed proportionally but not reprocessed.
            </div>

            {form.media_url.trim() && (
              <div className="admin-wide">
                <MediaThumb type={form.media_type} url={form.media_url.trim()} className="adm-ad-preview" />
              </div>
            )}

            <label className="admin-wide">
              Destination URL (optional)
              <input
                type="url"
                placeholder="https://advertiser.example"
                value={form.link_url ?? ''}
                onChange={e => updateField('link_url', e.target.value)}
              />
            </label>

            <label>
              Start date (optional)
              <input
                type="date"
                value={form.start_date ?? ''}
                onChange={e => updateField('start_date', e.target.value)}
              />
            </label>

            <label>
              End date (optional)
              <input
                type="date"
                min={form.start_date || undefined}
                value={form.end_date ?? ''}
                onChange={e => updateField('end_date', e.target.value)}
              />
            </label>

            <div className="admin-form-actions admin-wide">
              <button className="admin-button admin-primary" type="submit" disabled={busy || uploading || preparing || Boolean(pendingFile) || Boolean(togglingId)}>
                {busy ? 'Saving...' : isEditing ? 'Save changes' : 'Create campaign'}
              </button>
              {(isEditing || form.title || form.media_url) && (
                <button
                  className="admin-button admin-light"
                  type="button"
                  onClick={resetForm}
                  disabled={busy}
                >
                  {isEditing ? 'Cancel editing' : 'Clear form'}
                </button>
              )}
            </div>
          </div>
        </form>
      </section>

      {/* ADMIN-ONLY HISTORICAL ANALYTICS */}
      <AdPerformanceAnalytics ads={ads} />

      {/* CAMPAIGN LIST */}
      <section className="admin-panel">
        <div className="admin-panel-heading">
          <div>
            <h3>Campaigns</h3>
            <p>Showing {filteredAds.length} of {ads.length} campaigns.</p>
          </div>

          <div className="adm-ad-toolbar">
            <input
              className="admin-search"
              type="search"
              placeholder="Search campaigns"
              value={search}
              onChange={e => setSearch(e.target.value)}
              style={{ width: 200 }}
            />
            <select value={placementFilter} onChange={e => setPlacementFilter(e.target.value)}>
              <option value="all">All placements</option>
              {Object.entries(PLACEMENTS).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
            <button type="button" className="admin-button admin-light" onClick={exportCsv}>
              Export CSV
            </button>
          </div>
        </div>

        <div className="admin-filter-row">
          <div className="admin-tabs">
            {FILTER_TABS.map(tab => (
              <button
                key={tab.key}
                type="button"
                className={filter === tab.key ? 'active' : ''}
                onClick={() => setFilter(tab.key)}
              >
                {tab.label} ({tabCount(tab.key)})
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="admin-empty"><strong>Loading campaigns...</strong></div>
        ) : filteredAds.length === 0 ? (
          <div className="admin-empty">
            <strong>{ads.length === 0 ? 'No campaigns yet' : 'No campaigns match your filters'}</strong>
            <p>
              {ads.length === 0
                ? 'Create your first advertisement using the form above.'
                : 'Try a different tab, placement or search term.'}
            </p>
          </div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Campaign</th>
                  <th>Placement</th>
                  <th>Schedule</th>
                  <th>Performance</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredAds.map(ad => {
                  const status = campaignStatus(ad, today);
                  const mediaUrl = campaignMediaUrl(ad);

                  return (
                    <tr key={ad.id}>
                      <td>
                        <div className="adm-ad-cell">
                          <MediaThumb type={ad.media_type} url={mediaUrl} />
                          <div className="adm-ad-cell-copy">
                            <b title={ad.title}>{ad.title || 'Untitled campaign'}</b>
                            <small>{ad.media_type || 'image'}</small>
                            {mediaUrl && validHttpsUrl(mediaUrl) && (
                              <a className="admin-link-button" href={mediaUrl} target="_blank" rel="noopener noreferrer" title="Check the saved media URL">
                                Check image/video URL
                              </a>
                            )}
                            <span>
                              {ad.link_url ? (
                                <a
                                  className="admin-link-button"
                                  href={ad.link_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  Destination ↗
                                </a>
                              ) : (
                                <small>No destination</small>
                              )}
                            </span>
                          </div>
                        </div>
                      </td>

                      <td>
                        <div className="adm-ad-perf">
                          <span>{PLACEMENTS[ad.placement] || ad.placement || 'Sidebar'}</span>
                          <small>{DISPLAY_STYLES[ad.display_style] || ad.display_style || 'Static'}</small>
                        </div>
                      </td>

                      <td>
                        <div className="adm-ad-perf">
                          <span>{dateOnly(ad.start_date) || 'No start date'}</span>
                          <small>{ad.end_date ? `Ends ${dateOnly(ad.end_date)}` : 'No end date'}</small>
                        </div>
                      </td>

                      <td>
                        <div className="adm-ad-perf">
                          <span>{formatNumber(ad.impressions)} views · {formatNumber(ad.clicks)} clicks</span>
                          <small>CTR {ctr(ad)}</small>
                        </div>
                      </td>

                      <td>
                        <span className={`admin-status ${STATUS_CLASS[status]}`}>{status}</span>
                      </td>

                      <td>
                        <div className="admin-actions">
                          {currentAction?.id === ad.id && (
                            <small role="status" style={{ color: '#6351d9', fontWeight: 700 }}>
                              {currentAction.label}…
                            </small>
                          )}
                          <button type="button" className="admin-small-button" onClick={() => startEdit(ad)} disabled={busy || Boolean(togglingId)}>
                            Edit
                          </button>
                          <button
                            type="button"
                            className="admin-small-button"
                            onClick={() => toggleCampaign(ad)}
                            disabled={busy || Boolean(togglingId)}
                            aria-busy={togglingId === ad.id}
                            aria-label={`${ad.is_active ? 'Pause' : 'Activate'} ${ad.title || 'campaign'}`}
                          >
                            {togglingId === ad.id
                              ? 'Updating...'
                              : ad.is_active
                                ? 'Pause'
                                : 'Activate'}
                          </button>
                          <button type="button" className="admin-small-button" onClick={() => duplicateCampaign(ad)} disabled={busy || Boolean(togglingId)}>
                            Duplicate
                          </button>
                          <button type="button" className="admin-small-button" onClick={() => resetStats(ad)} disabled={busy || Boolean(togglingId)}>
                            Reset stats
                          </button>
                          <button type="button" className="admin-small-button admin-red" onClick={() => deleteCampaign(ad)} disabled={busy || Boolean(togglingId)}>
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}