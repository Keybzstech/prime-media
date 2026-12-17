import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../supabaseClient';

// Bounds control the displayed size, NOT the uploaded file's dimensions.
// The actual media ratio is measured after load, so no image/video is stretched.
const BOUNDS = {
  header_top: { width: 1100, height: 260 },
  header_bottom: { width: 1100, height: 260 },
  header: { width: 1100, height: 260 },
  sidebar: { width: 330, height: 360 },
  article: { width: 760, height: 380 },
  article_top: { width: 760, height: 380 },
  article_middle: { width: 760, height: 380 },
  article_bottom: { width: 760, height: 380 },
  overlay: { width: 310, height: 210 }
};

export default function TrackedAdvertisement({ ad, onClose }) {
  const containerRef = useRef(null);
  const mediaRef = useRef(null);
  const viewIdRef = useRef(null);
  const impressionAttemptedRef = useRef(false);
  const [mediaReady, setMediaReady] = useState(false);
  const [mediaFailed, setMediaFailed] = useState(false);
  const [mediaDimensions, setMediaDimensions] = useState(null);

  if (!viewIdRef.current) viewIdRef.current = crypto.randomUUID();

  const adId = ad?.id;
  const mediaUrl = ad?.media_url || ad?.image_url || ad?.video_url || '';
  const isVideo = ad?.media_type === 'video' || (!ad?.media_type && Boolean(ad?.video_url));
  const destination = ad?.link_url || '';
  const placement = ad?.display_style === 'overlay' ? 'overlay' : (ad?.placement || 'sidebar');
  const bounds = BOUNDS[placement] || BOUNDS.sidebar;

  const recordEvent = useCallback(async eventType => {
    if (!supabase || !adId) return false;
    try {
      const { data, error } = await supabase.rpc('newsroom_record_ad_event', {
        p_ad_id: adId,
        p_event_type: eventType,
        p_view_id: viewIdRef.current
      });
      if (error) throw error;
      return Boolean(data?.recorded);
    } catch (error) {
      // Preserve the website and outgoing link even if analytics are temporarily unavailable.
      console.warn(`Advertisement ${eventType} tracking failed:`, error);
      return false;
    }
  }, [adId]);

  const markReady = (width, height) => {
    if (width > 0 && height > 0) {
      setMediaDimensions({ width, height });
    }
    setMediaReady(true);
    setMediaFailed(false);
  };

  // Reset per-campaign impressions, including when an image is already cached.
  useEffect(() => {
    impressionAttemptedRef.current = false;
    viewIdRef.current = crypto.randomUUID();
    setMediaReady(false);
    setMediaFailed(false);
    setMediaDimensions(null);
    const node = mediaRef.current;
    if (!node || !adId || !mediaUrl) return;
    if (isVideo && node.readyState >= 1) {
      markReady(node.videoWidth, node.videoHeight);
    } else if (!isVideo && node.complete && node.naturalWidth > 0) {
      markReady(node.naturalWidth, node.naturalHeight);
    }
  }, [adId, mediaUrl, isVideo]);

  // Count an impression after media loads and >=50% of the ad remains visible for 1s.
  useEffect(() => {
    if (!adId || !mediaReady || mediaFailed || !containerRef.current) return undefined;
    let timer = null;
    let visible = false;
    const clear = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };
    const schedule = () => {
      if (document.hidden || !visible || impressionAttemptedRef.current) {
        clear();
        return;
      }
      if (timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        if (document.hidden || !visible || impressionAttemptedRef.current) return;
        impressionAttemptedRef.current = true;
        void recordEvent('impression');
      }, 1000);
    };
    if (!('IntersectionObserver' in window)) return undefined;
    const observer = new IntersectionObserver(entries => {
      const entry = entries[0];
      visible = Boolean(entry?.isIntersecting && entry.intersectionRatio >= 0.5);
      schedule();
    }, { threshold: [0, 0.5, 1] });
    observer.observe(containerRef.current);
    document.addEventListener('visibilitychange', schedule);
    return () => {
      clear();
      observer.disconnect();
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [adId, mediaReady, mediaFailed, recordEvent]);

  if (!adId || !mediaUrl) return null;

  // Scale each creative to the best width allowed by its OWN aspect ratio
  // and the placement's maximum height. max-width:100% handles smaller screens.
  const scaledWidth = mediaDimensions
    ? Math.min(bounds.width, Math.round(bounds.height * mediaDimensions.width / mediaDimensions.height))
    : bounds.width;
  const mediaStyle = {
    width: `${Math.max(1, scaledWidth)}px`,
    maxWidth: '100%',
    height: 'auto',
    maxHeight: `${bounds.height}px`,
    objectFit: 'contain'
  };

  const media = mediaFailed
    ? <div className="news-advertisement-fallback" role="status">Advertisement media unavailable</div>
    : isVideo
      ? <video
          ref={mediaRef}
          src={mediaUrl}
          controls
          muted
          playsInline
          preload="metadata"
          style={mediaStyle}
          onLoadedMetadata={event => markReady(event.currentTarget.videoWidth, event.currentTarget.videoHeight)}
          onError={() => { setMediaFailed(true); setMediaReady(false); }}
        />
      : <img
          ref={mediaRef}
          src={mediaUrl}
          alt={ad.title || 'Advertisement'}
          loading="lazy"
          style={mediaStyle}
          onLoad={event => markReady(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)}
          onError={() => { setMediaFailed(true); setMediaReady(false); }}
        />;

  return (
    <section
      ref={containerRef}
      className={`news-advertisement news-advertisement-${placement}`}
      aria-label="Advertisement"
    >
      <div className="news-advertisement-label">ADVERTISEMENT</div>
      {onClose && (
        <button type="button" className="news-advertisement-close" onClick={onClose} aria-label="Close advertisement">×</button>
      )}
      <div className="news-advertisement-media">
        {destination && !isVideo && !mediaFailed ? (
          <a href={destination} target="_blank" rel="noopener noreferrer sponsored" onClick={() => { void recordEvent('click'); }}>
            {media}
          </a>
        ) : (
          <>
            {media}
            {destination && isVideo && !mediaFailed && (
              <a className="news-advertisement-visit" href={destination} target="_blank" rel="noopener noreferrer sponsored" onClick={() => { void recordEvent('click'); }}>
                Visit advertiser ↗
              </a>
            )}
          </>
        )}
      </div>
    </section>
  );
}
