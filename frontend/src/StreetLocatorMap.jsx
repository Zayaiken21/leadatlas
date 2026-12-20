import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

function pinColor(b) {
  if (Number(b.opportunity_score) >= 75) return "#d97706"; // Priority gold
  if (b.website_status === "no_website") return "#dc2626"; // No website crimson
  return "#1d4ed8"; // Royal blue
}

function escapeHtml(raw) {
  return String(raw || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function createPinIcon(num, color, active) {
  const size = active ? 36 : 28;
  const height = active ? 44 : 35;
  const stroke = active ? "#fef08a" : "#ffffff";
  const sw = active ? 2.6 : 2;
  return L.divIcon({
    className: "locator-pin-wrap",
    html: `<svg width="${size}" height="${height}" viewBox="0 0 28 35" xmlns="http://www.w3.org/2000/svg" style="filter:drop-shadow(0 2px 5px rgba(15,23,42,0.45));">
      <path d="M14 1.5C7.1 1.5 1.5 7.1 1.5 14c0 9.1 12.5 19.5 12.5 19.5S26.5 23.1 26.5 14C26.5 7.1 20.9 1.5 14 1.5z" fill="${color}" stroke="${stroke}" stroke-width="${sw}"/>
      <text x="14" y="17.5" text-anchor="middle" fill="#ffffff" font-family="system-ui,-apple-system,sans-serif" font-size="${num >= 100 ? "9" : "10.5"}" font-weight="700">${num}</text>
    </svg>`,
    iconSize: [size, height],
    iconAnchor: [size / 2, height - 1],
    popupAnchor: [0, -(height - 4)],
  });
}

function formatStatus(status) {
  return String(status || "").replaceAll("_", " ");
}

function displayPhone(b) {
  if (Array.isArray(b.phones) && b.phones.length > 0) return b.phones[0];
  return b.phone || null;
}

export default function StreetLocatorMap({
  businesses = [],
  lastJob = null,
  activeCategoryLabel = "",
  onOpenGlobe,
}) {
  const mapElRef = useRef(null);
  const mapRef = useRef(null);
  const markersLayerRef = useRef(null);
  const markerByIdRef = useRef(new Map());
  const cardRefs = useRef(new Map());
  const selectedIdRef = useRef(null);
  const focusTimerRef = useRef(null);

  const [selectedId, setSelectedId] = useState(null);
  const [query, setQuery] = useState("");
  const [mobileTab, setMobileTab] = useState("split"); // "split" | "map" | "list"

  selectedIdRef.current = selectedId;

  useEffect(() => {
    setSelectedId(null);
    setQuery("");
  }, [lastJob?.id]);

  useEffect(() => {
    return () => {
      if (focusTimerRef.current) clearTimeout(focusTimerRef.current);
    };
  }, []);

  const pinned = useMemo(
    () =>
      businesses.filter(
        (b) => Number.isFinite(Number(b.latitude)) && Number.isFinite(Number(b.longitude))
      ),
    [businesses]
  );

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return pinned;
    return pinned.filter((b) =>
      [b.name, b.address, b.city, b.region, b.country, b.category, b.phone || ""]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [pinned, query]);

  const areaTitle =
    lastJob?.resolved_area_name ||
    lastJob?.search_area_label ||
    (visible[0]?.city ? `${visible[0].city}` : "Business Locator");

  // Initialize Leaflet map once
  useEffect(() => {
    const el = mapElRef.current;
    if (!el || mapRef.current) return undefined;

    const map = L.map(el, {
      center: [40.7128, -74.006],
      zoom: 11,
      zoomControl: true,
      scrollWheelZoom: true,
      attributionControl: true,
    });

    // Crisp, calm, street-level CARTO Voyager tiles (shows real roads, neighborhoods, boroughs, rivers, parks)
    L.tileLayer("https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png", {
      attribution: "&copy; OpenStreetMap contributors &copy; CARTO",
      subdomains: "abcd",
      maxZoom: 19,
    }).addTo(map);

    const layer = L.layerGroup().addTo(map);
    mapRef.current = map;
    markersLayerRef.current = layer;

    const ro = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      markersLayerRef.current = null;
      markerByIdRef.current.clear();
    };
  }, []);

  // Sync numbered pins and auto-fit bounds cleanly to the active run
  useEffect(() => {
    const map = mapRef.current;
    const layer = markersLayerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    markerByIdRef.current.clear();

    const bounds = [];
    visible.forEach((b, idx) => {
      const lat = Number(b.latitude);
      const lon = Number(b.longitude);
      const num = idx + 1;
      const isActive = b.id === selectedIdRef.current;
      const marker = L.marker([lat, lon], {
        icon: createPinIcon(num, pinColor(b), isActive),
        zIndexOffset: isActive ? 900 : 0,
      });

      const addressLine = [b.address, b.city, b.region, b.country].filter(Boolean).join(", ");
      const phone = displayPhone(b);
      const distText =
        b.distance_miles != null && b.search_distance_origin
          ? `${b.distance_miles} mi from ${escapeHtml(b.search_distance_origin)}`
          : "";
      const siteHref = b.website
        ? b.website.includes("://")
          ? b.website
          : `https://${b.website}`
        : null;

      marker.bindPopup(
        `<div class="loc-popup">
          <strong>${escapeHtml(b.name)}</strong>
          <div class="loc-popup-cat">${escapeHtml(formatStatus(b.category))} · ${escapeHtml(formatStatus(b.website_status))}</div>
          ${addressLine ? `<div class="loc-popup-addr">${escapeHtml(addressLine)}</div>` : ""}
          ${distText ? `<div class="loc-popup-meta">${distText}</div>` : ""}
          <div class="loc-popup-links">
            ${phone ? `<a href="tel:${escapeHtml(phone)}">${escapeHtml(phone)}</a>` : ""}
            ${siteHref ? `<a href="${escapeHtml(siteHref)}" target="_blank" rel="noreferrer">Website</a>` : ""}
          </div>
        </div>`,
        { maxWidth: 250 }
      );

      marker.on("click", () => {
        setSelectedId(b.id);
        const card = cardRefs.current.get(b.id);
        if (card) card.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });

      marker.addTo(layer);
      markerByIdRef.current.set(b.id, marker);
      bounds.push([lat, lon]);
    });

    if (bounds.length === 1) {
      map.setView(bounds[0], 14, { animate: false });
    } else if (bounds.length > 1) {
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 14, animate: false });
    } else if (
      Number.isFinite(Number(lastJob?.search_center_lat)) &&
      Number.isFinite(Number(lastJob?.search_center_lon))
    ) {
      map.setView([Number(lastJob.search_center_lat), Number(lastJob.search_center_lon)], 11);
    }
  }, [visible, lastJob?.id, lastJob?.search_center_lat, lastJob?.search_center_lon]);

  // Update active marker highlight when selection changes
  useEffect(() => {
    visible.forEach((b, idx) => {
      const marker = markerByIdRef.current.get(b.id);
      if (!marker) return;
      const isActive = b.id === selectedId;
      marker.setIcon(createPinIcon(idx + 1, pinColor(b), isActive));
      marker.setZIndexOffset(isActive ? 900 : 0);
    });
  }, [selectedId, visible]);

  function focusBusiness(b) {
    setSelectedId(b.id);
    const wasListOnly = mobileTab === "list";
    if (wasListOnly) setMobileTab("split");
    if (focusTimerRef.current) clearTimeout(focusTimerRef.current);

    const runFocus = () => {
      const map = mapRef.current;
      const marker = markerByIdRef.current.get(b.id);
      if (!map || !Number.isFinite(Number(b.latitude)) || !Number.isFinite(Number(b.longitude))) {
        return;
      }
      if (wasListOnly) map.invalidateSize({ animate: false });
      map.flyTo([Number(b.latitude), Number(b.longitude)], Math.max(map.getZoom(), 14), {
        duration: 0.65,
      });
      focusTimerRef.current = setTimeout(() => {
        marker?.openPopup();
      }, 300);
    };

    if (wasListOnly) {
      requestAnimationFrame(() => requestAnimationFrame(runFocus));
    } else {
      runFocus();
    }
  }

  function fitAll() {
    const map = mapRef.current;
    if (!map || visible.length === 0) return;
    if (visible.length === 1) {
      map.flyTo([Number(visible[0].latitude), Number(visible[0].longitude)], 14, { duration: 0.6 });
    } else {
      const bounds = visible.map((b) => [Number(b.latitude), Number(b.longitude)]);
      map.flyToBounds(bounds, { padding: [36, 36], maxZoom: 14, duration: 0.6 });
    }
  }

  return (
    <section className={`locator-page mobile-${mobileTab}`} aria-label="Interactive street map locator">
      {/* Compact top bar with view switches + legend */}
      <header className="locator-header">
        <div className="locator-header-title">
          <h1>{areaTitle}</h1>
          <p>
            {visible.length} location{visible.length === 1 ? "" : "s"}
            {activeCategoryLabel ? ` · ${activeCategoryLabel}` : ""}
          </p>
        </div>

        <div className="locator-legend" aria-label="Pin colors">
          <span><i className="dot dot-gold" />Priority</span>
          <span><i className="dot dot-crimson" />No site</span>
          <span><i className="dot dot-royal" />Other</span>
        </div>

        <div className="locator-header-actions">
          <button type="button" className="secondary" onClick={fitAll}>
            Fit all
          </button>
          <button type="button" className="secondary" onClick={onOpenGlobe}>
            3D Globe
          </button>
        </div>
      </header>

      {/* Mobile-only quick layout switch */}
      <div className="locator-mobile-switch" role="tablist" aria-label="Map layout">
        <button
          type="button"
          className={mobileTab === "split" ? "active" : ""}
          onClick={() => setMobileTab("split")}
        >
          Split
        </button>
        <button
          type="button"
          className={mobileTab === "map" ? "active" : ""}
          onClick={() => setMobileTab("map")}
        >
          Map
        </button>
        <button
          type="button"
          className={mobileTab === "list" ? "active" : ""}
          onClick={() => setMobileTab("list")}
        >
          List ({visible.length})
        </button>
      </div>

      {/* Main Bright Horizons-style split locator: scrollable cards left + real street map right */}
      <div className="locator-body">
        <aside className="locator-sidebar" aria-label="Business list">
          <div className="locator-search-wrap">
            <input
              type="search"
              placeholder="Filter visible locations…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Filter visible locations"
            />
          </div>

          <div className="locator-list">
            {visible.length === 0 ? (
              <p className="locator-empty">
                No mapped locations match this run. Run a discovery job on the Dashboard first.
              </p>
            ) : (
              visible.map((b, idx) => {
                const phone = displayPhone(b);
                const isActive = b.id === selectedId;
                const address = [b.address, b.city, b.region].filter(Boolean).join(", ");
                return (
                  <button
                    key={b.id}
                    type="button"
                    ref={(node) => {
                      if (node) cardRefs.current.set(b.id, node);
                      else cardRefs.current.delete(b.id);
                    }}
                    className={`locator-card${isActive ? " active" : ""}`}
                    onClick={() => focusBusiness(b)}
                  >
                    <span
                      className="locator-badge"
                      style={{ background: pinColor(b) }}
                    >
                      {idx + 1}
                    </span>
                    <span className="locator-card-body">
                      <strong>{b.name}</strong>
                      <span className="locator-card-addr">
                        {address || b.country || "Location pin"}
                      </span>
                      <span className="locator-card-meta">
                        {formatStatus(b.website_status)}
                        {phone ? ` · ${phone}` : ""}
                        {b.distance_miles != null && b.search_distance_origin
                          ? ` · ${b.distance_miles} mi`
                          : ""}
                      </span>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        <div className="locator-map-wrap">
          <div ref={mapElRef} className="locator-map-canvas" />
        </div>
      </div>
    </section>
  );
}
