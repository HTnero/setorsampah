<script lang="ts">
  /**
   * A map for a pickup pin (AREA-2) or a service area and hub (AREA-1). Leaflet and its
   * styles load only when a map is shown, so other screens stay small (DESIGN 10.8).
   * Tapping the map sets the pin, or adds a corner to the area.
   */
  import { onMount } from 'svelte';
  import type * as Leaflet from 'leaflet';
  import { t } from '$lib/i18n';
  import type { LatLng } from '$lib/booking';

  const TILE_URL: string =
    import.meta.env.VITE_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const TILE_ATTRIBUTION: string = import.meta.env.VITE_TILE_ATTRIBUTION || '© OpenStreetMap';

  interface Props {
    label: string;
    center: LatLng;
    /** What a tap on the map sets. */
    mode?: 'point' | 'polygon' | 'view';
    point?: LatLng | null;
    polygon?: LatLng[];
    /** A service area drawn for reference. */
    outline?: LatLng[] | null;
    /** Moves the map here whenever it changes, for example after "use my location". */
    focus?: LatLng | null;
  }

  let {
    label,
    center,
    mode = 'view',
    point = $bindable(null),
    polygon = $bindable([]),
    outline = null,
    focus = null,
  }: Props = $props();

  let container = $state<HTMLDivElement>();
  let failed = $state(false);
  let L: typeof Leaflet | null = null;
  let map: Leaflet.Map | null = null;
  let layers: Leaflet.Layer[] = [];

  const BRAND = '#1f6f43';
  const PIN = '#b3261e';

  function draw(): void {
    if (!L || !map) return;
    for (const layer of layers) layer.remove();
    layers = [];
    const add = (layer: Leaflet.Layer) => {
      layer.addTo(map as Leaflet.Map);
      layers.push(layer);
    };
    if (outline && outline.length > 2) {
      add(
        L.polygon(
          outline.map((p) => [p.lat, p.lng] as [number, number]),
          { color: BRAND, weight: 2, fillOpacity: 0.08, interactive: false },
        ),
      );
    }
    if (polygon.length > 0) {
      const corners = polygon.map((p) => [p.lat, p.lng] as [number, number]);
      add(
        polygon.length > 2
          ? L.polygon(corners, { color: BRAND, weight: 3, fillOpacity: 0.15 })
          : L.polyline(corners, { color: BRAND, weight: 3 }),
      );
      for (const corner of corners) {
        add(L.circleMarker(corner, { radius: 5, color: BRAND, fillOpacity: 1 }));
      }
    }
    if (point) {
      add(L.circleMarker([point.lat, point.lng], { radius: 10, color: PIN, fillOpacity: 0.9 }));
    }
  }

  onMount(() => {
    let cancelled = false;
    void (async () => {
      try {
        const leaflet = await import('leaflet');
        await import('leaflet/dist/leaflet.css');
        if (cancelled || !container) return;
        L = leaflet;
        map = leaflet.map(container).setView([center.lat, center.lng], 16);
        leaflet
          // Production sets a tile provider at build time (stage 7.5); OpenStreetMap's own
          // tiles are for development and light use only.
          .tileLayer(TILE_URL, { maxZoom: 19, attribution: TILE_ATTRIBUTION })
          .addTo(map);
        map.on('click', (event: Leaflet.LeafletMouseEvent) => {
          const tapped = { lat: event.latlng.lat, lng: event.latlng.lng };
          if (mode === 'point') point = tapped;
          else if (mode === 'polygon') polygon = [...polygon, tapped];
        });
        const area = outline && outline.length > 2 ? outline : polygon.length > 2 ? polygon : null;
        if (area) map.fitBounds(area.map((p) => [p.lat, p.lng] as [number, number]));
        draw();
      } catch {
        failed = true;
      }
    })();
    return () => {
      cancelled = true;
      map?.remove();
      map = null;
    };
  });

  $effect(() => {
    void [point, polygon, outline];
    draw();
  });

  $effect(() => {
    if (focus && map) map.setView([focus.lat, focus.lng], 17);
  });
</script>

<div class="map" bind:this={container} role="application" aria-label={label}></div>
{#if failed}
  <p class="banner warning" role="status">{t('map.failed')}</p>
{/if}

<style>
  .map {
    height: 320px;
    border-radius: var(--radius);
    border: 1px solid var(--color-border);
    background: var(--color-surface-muted);
    z-index: 0;
  }
</style>
