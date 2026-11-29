import React, { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { LocateFixed } from "lucide-react";

// Leaflet + OpenStreetMap tiles (no API key). Lazy-loaded so Leaflet stays out
// of the main bundle. Markers are divIcons (no dependency on Leaflet's default
// image assets, which bundlers tend to break).
//
// The marker is the sender's avatar with a pulsing ring while the share is
// live - the same idea as WhatsApp / Snapchat - and the map follows them until
// the viewer pans by hand, at which point a "recenter" button appears.

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const pinHtml = ({ avatar, name, live }) => {
  const initial = esc((name || "?").trim().charAt(0).toUpperCase() || "?");
  const face = avatar
    ? `<img src="${esc(avatar)}" alt="" draggable="false" onerror="this.remove()" />`
    : "";
  return `<div class="loc-pin ${live ? "loc-pin--live" : ""}"><span class="loc-pin__pulse"></span><span class="loc-pin__face"><b>${initial}</b>${face}</span><span class="loc-pin__tip"></span></div>`;
};

const LiveLocationMap = ({ lat, lng, accuracy, live, label, avatar, name, interactive = true, zoom = 16, showRecenter = true, className = "" }) => {
  const elRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const circleRef = useRef(null);
  const followRef = useRef(true);
  const [following, setFollowing] = useState(true);

  useEffect(() => {
    const map = L.map(elRef.current, {
      zoomControl: false,
      attributionControl: true,
      scrollWheelZoom: interactive,
      dragging: interactive,
      touchZoom: interactive,
      doubleClickZoom: interactive,
      boxZoom: false,
      keyboard: false,
      tap: interactive,
    }).setView([lat, lng], zoom);
    L.control.attribution({ prefix: false }).addTo(map);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>',
    }).addTo(map);
    if (interactive) L.control.zoom({ position: "bottomleft" }).addTo(map);

    const icon = L.divIcon({ className: "", iconSize: [46, 56], iconAnchor: [23, 52], html: pinHtml({ avatar, name, live }) });
    markerRef.current = L.marker([lat, lng], { icon, title: label || "Location", keyboard: false, interactive: false }).addTo(map);
    circleRef.current = L.circle([lat, lng], { radius: accuracy || 0, weight: 1, opacity: 0.35, fillOpacity: 0.08, interactive: false }).addTo(map);

    // Stop auto-following once the viewer pans / zooms by hand.
    map.on("dragstart", () => {
      followRef.current = false;
      setFollowing(false);
    });
    mapRef.current = map;
    // The container may still be animating in; recompute size once settled.
    const t = setTimeout(() => map.invalidateSize(), 250);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => map.invalidateSize()) : null;
    ro?.observe(elRef.current);
    return () => {
      clearTimeout(t);
      ro?.disconnect();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    markerRef.current?.setLatLng([lat, lng]);
    circleRef.current?.setLatLng([lat, lng]).setRadius(accuracy || 0);
    if (followRef.current) map.panTo([lat, lng], { animate: true, duration: 0.6 });
  }, [lat, lng, accuracy]);

  useEffect(() => {
    markerRef.current?.setIcon(L.divIcon({ className: "", iconSize: [46, 56], iconAnchor: [23, 52], html: pinHtml({ avatar, name, live }) }));
  }, [avatar, name, live]);

  const recenter = () => {
    followRef.current = true;
    setFollowing(true);
    mapRef.current?.setView([lat, lng], Math.max(mapRef.current.getZoom(), 15), { animate: true });
  };

  return (
    <div className={`relative w-full h-full ${className}`}>
      <div ref={elRef} className="w-full h-full" role="application" aria-label={label || "Map"} />
      {interactive && showRecenter && !following && (
        <button
          type="button"
          onClick={recenter}
          aria-label="Center on location"
          className="absolute right-2 bottom-8 z-[500] w-10 h-10 rounded-full bg-white text-slate-800 shadow-lg flex items-center justify-center hover:bg-slate-100"
        >
          <LocateFixed size={18} />
        </button>
      )}
    </div>
  );
};

export default LiveLocationMap;
