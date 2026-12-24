<script lang="ts">
  /**
   * Admin Redesign v2 — AdminAppShell
   *
   * Hamburger + heading top bar. Drawer is the ONLY navigation.
   * No sidebar, no bottom nav, no "More" sheet.
   *
   * Drawer groups:
   *   COMMAND    → Overview
   *   SOURCES    → Embed, DirectStream, Categories
   *   SYSTEM     → Live TV, Downloads, Feature Control, Add-ons, Notifications
   *   ANALYTICS  → PostHog ↗, Clarity ↗ (external links)
   *
   * Warm charcoal + amber theme (no blue).
   */

  import { onMount, onDestroy } from 'svelte';
  import { page as pageInfo } from '$app/state';
  import type { Snippet } from 'svelte';
  import { env as publicEnv } from '$env/dynamic/public';
  import {
    LayoutGrid, Code, Play, FolderTree, Tv, Download, Layers,
    Puzzle, Bell, BarChart3, Eye, Menu, X, ExternalLink, Megaphone, BadgeCheck, Send, TrendingUp
  } from 'lucide-svelte';

  type NavItem = {
    id: string;
    label: string;
    href: string;
    icon: typeof LayoutGrid;
    matchPrefix?: string;
    external?: boolean;
    badge?: string;
  };

  type NavGroup = {
    id: string;
    label: string;
    items: NavItem[];
  };

  let {
    active = '' as string,
    eyebrow = '' as string,
    title = '' as string,
    children
  }: {
    active?: string;
    eyebrow?: string;
    title?: string;
    children: Snippet;
  } = $props();

  // ── Drawer state ──────────────────────────────────────────────
  let drawerOpen = $state(false);

  function openDrawer() { drawerOpen = true; }
  function closeDrawer() { drawerOpen = false; }

  function toggleDrawer() {
    drawerOpen = !drawerOpen;
  }

  // Close drawer on Escape
  function onKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      drawerOpen = false;
    }
  }

  onMount(() => {
    document.addEventListener('keydown', onKeydown);
  });
  onDestroy(() => {
    if (typeof document !== 'undefined') document.removeEventListener('keydown', onKeydown);
  });

  // ── Route-aware title + eyebrow ───────────────────────────────
  const routeMap: Record<string, { eyebrow: string; title: string }> = {
    '/admin': { eyebrow: 'Mavero / Control', title: 'Overview' },
    '/admin/embed': { eyebrow: 'Mavero / Sources', title: 'Embed' },
    '/admin/directstream': { eyebrow: 'Mavero / Sources', title: 'DirectStream' },
    '/admin/categories': { eyebrow: 'Mavero / Sources', title: 'Categories' },
    '/admin/system/livetv': { eyebrow: 'Mavero / System', title: 'Live TV' },
    '/admin/system/downloads': { eyebrow: 'Mavero / System', title: 'Downloads' },
    '/admin/system/feature-control': { eyebrow: 'Mavero / System', title: 'Feature Control' },
    '/admin/system/integrations': { eyebrow: 'Mavero / System', title: 'Add-ons' },
    '/admin/notifications': { eyebrow: 'Mavero / System', title: 'Notifications' },
    '/admin/channel': { eyebrow: 'Mavero / System', title: 'Channel' },
  };

  const currentPath = $derived(pageInfo.url.pathname);
  const routeInfo = $derived(routeMap[currentPath] ?? { eyebrow: eyebrow || 'Mavero', title: title || 'Admin' });

  function isItemActive(item: NavItem): boolean {
    if (item.external) return false;
    if (active && item.id === active) return true;
    const prefix = item.matchPrefix ?? item.href;
    if (prefix === '/admin') return currentPath === '/admin';
    return currentPath === prefix || currentPath.startsWith(prefix + '/');
  }

  function handleNavClick(item: NavItem, e: MouseEvent) {
    if (item.external) {
      e.preventDefault();
      window.open(item.href, '_blank', 'noopener,noreferrer');
    }
    closeDrawer();
  }

  // ── Analytics URLs ────────────────────────────────────────────
  const analyticsProviders = $derived.by(() => {
    const ingestHost = (publicEnv.PUBLIC_POSTHOG_HOST ?? 'https://eu.i.posthog.com').replace(/\/+$/, '');
    const phHost = ingestHost.replace('://i.', '://').replace('://eu.i.', '://eu.');
    const phProject = (publicEnv.PUBLIC_POSTHOG_PROJECT_ID ?? '').trim();
    const clarityId = (publicEnv.PUBLIC_CLARITY_ID ?? '').trim();
    return {
      posthog: phProject ? `${phHost}/project/${phProject}` : phHost,
      clarity: clarityId ? `https://clarity.microsoft.com/projects/view/${clarityId}/dashboard` : 'https://clarity.microsoft.com/',
      ga: 'https://analytics.google.com/',
    };
  });

  // ── Nav groups ────────────────────────────────────────────────
  const navGroups: NavGroup[] = [
    {
      id: 'command',
      label: 'Command',
      items: [
        { id: 'overview', label: 'Overview', href: '/admin', icon: LayoutGrid },
      ]
    },
    {
      id: 'sources',
      label: 'Sources',
      items: [
        { id: 'embed', label: 'Embed', href: '/admin/embed', icon: Code, matchPrefix: '/admin/embed' },
        { id: 'directstream', label: 'DirectStream', href: '/admin/directstream', icon: Play, matchPrefix: '/admin/directstream' },
        { id: 'categories', label: 'Categories', href: '/admin/categories', icon: FolderTree, matchPrefix: '/admin/categories' },
      ]
    },
    {
      id: 'system',
      label: 'System',
      items: [
        { id: 'livetv', label: 'Live TV', href: '/admin/system/livetv', icon: Tv, matchPrefix: '/admin/system/livetv' },
        { id: 'downloads', label: 'Downloads', href: '/admin/system/downloads', icon: Download, matchPrefix: '/admin/system/downloads' },
        { id: 'feature-control', label: 'Feature Control', href: '/admin/system/feature-control', icon: Layers, matchPrefix: '/admin/system/feature-control' },
        { id: 'integrations', label: 'Add-ons', href: '/admin/system/integrations', icon: Puzzle, matchPrefix: '/admin/system/integrations' },
        { id: 'notifications', label: 'Notifications', href: '/admin/notifications', icon: Bell, matchPrefix: '/admin/notifications' },
        { id: 'ads', label: 'Ads', href: '/admin/ads', icon: Megaphone, matchPrefix: '/admin/ads' },
        { id: 'subscriptions', label: 'Subscriptions', href: '/admin/subscriptions', icon: BadgeCheck, matchPrefix: '/admin/subscriptions' },
        { id: 'channel', label: 'Channel', href: '/admin/channel', icon: Send, matchPrefix: '/admin/channel' },
      ]
    },
    {
      id: 'analytics',
      label: 'Analytics',
      items: [
        { id: 'ga', label: 'Google Analytics', href: analyticsProviders.ga, icon: TrendingUp, external: true },
        { id: 'posthog', label: 'PostHog', href: analyticsProviders.posthog, icon: BarChart3, external: true },
        { id: 'clarity', label: 'Clarity', href: analyticsProviders.clarity, icon: Eye, external: true },
      ]
    },
  ];
</script>

<!-- Top bar: hamburger + heading, nothing else global -->
<header class="mav-topbar">
  <button class="mav-burger" onclick={toggleDrawer} aria-label="Open menu" aria-expanded={drawerOpen}>
    <Menu size={19} />
  </button>
  <div class="mav-title-wrap">
    <div class="mav-eyebrow">{routeInfo.eyebrow}</div>
    <h1>{routeInfo.title}</h1>
  </div>
</header>

<!-- Scrim -->
<div class="mav-scrim" class:on={drawerOpen} onclick={closeDrawer} role="presentation"></div>

<!-- Drawer — the ONLY navigation -->
<aside class="mav-drawer" class:on={drawerOpen} aria-label="Admin navigation">
  <div class="mav-drawer-head">
    <div class="mav-brand">
      <span class="mav-brand-mark">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
          <path d="M4 20V4h3.2l4.8 7.2L16.8 4H20v16h-3v-9.6l-4.8 7-4.8-7V20H4z"/>
        </svg>
      </span>
      <div>
        <div class="mav-brand-name">MAVERO</div>
        <div class="mav-brand-sub">Admin</div>
      </div>
    </div>
    <button class="mav-icon-btn" onclick={closeDrawer} aria-label="Close menu">
      <X size={15} />
    </button>
  </div>
  <nav class="mav-drawer-body">
    {#each navGroups as group (group.id)}
      <div class="mav-nav-group">
        <div class="mav-nav-label">{group.label}</div>
        {#each group.items as item (item.id)}
          <a
            href={item.href}
            class="mav-nav-item"
            class:on={isItemActive(item)}
            onclick={(e) => handleNavClick(item, e)}
            target={item.external ? '_blank' : undefined}
            rel={item.external ? 'noopener noreferrer' : undefined}
          >
            <item.icon size={17} />
            <span>{item.label}</span>
            {#if item.badge}
              <span class="mav-badge">{item.badge}</span>
            {/if}
            {#if item.external}
              <ExternalLink size={12} class="mav-ext" />
            {/if}
          </a>
        {/each}
      </div>
    {/each}
  </nav>
</aside>

<!-- Page content -->
<main class="mav-main">
  {@render children()}
</main>

<style>
  /* ── Top bar ──────────────────────────────────────────── */
  .mav-topbar {
    position: sticky;
    top: 0;
    z-index: 40;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 14px clamp(14px, 3vw, 28px);
    background: linear-gradient(180deg, rgba(11, 10, 9, 0.97), rgba(11, 10, 9, 0.84) 72%, transparent);
    backdrop-filter: blur(14px);
    -webkit-backdrop-filter: blur(14px);
    border-bottom: 1px solid var(--a2-border);
  }
  .mav-burger {
    width: 40px;
    height: 40px;
    border-radius: 12px;
    flex: 0 0 auto;
    display: grid;
    place-items: center;
    background: var(--a2-surface-1);
    border: 1px solid var(--a2-border-strong);
    color: var(--a2-text);
    cursor: pointer;
    transition: background 0.16s, transform 0.12s;
  }
  .mav-burger:hover { background: var(--a2-surface-2); }
  .mav-burger:active { transform: scale(0.94); }
  .mav-title-wrap { min-width: 0; flex: 1 1 auto; }
  .mav-eyebrow {
    font-family: var(--a2-font-mono);
    font-size: 9.5px;
    letter-spacing: 0.18em;
    text-transform: uppercase;
    color: var(--a2-amber);
    margin-bottom: 3px;
  }
  .mav-topbar h1 {
    font-size: clamp(18px, 2.6vw, 24px);
    font-weight: 600;
    letter-spacing: -0.02em;
    line-height: 1.15;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    margin: 0;
    color: var(--a2-text);
  }

  /* ── Scrim ───────────────────────────────────────────── */
  .mav-scrim {
    position: fixed;
    inset: 0;
    background: rgba(6, 4, 3, 0.66);
    backdrop-filter: blur(2px);
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.22s;
    z-index: 50;
  }
  .mav-scrim.on { opacity: 1; pointer-events: auto; }

  /* ── Drawer ──────────────────────────────────────────── */
  .mav-drawer {
    position: fixed;
    top: 0;
    left: 0;
    bottom: 0;
    width: min(318px, 86vw);
    z-index: 60;
    background: var(--a2-glass);
    border-right: 1px solid var(--a2-border-strong);
    backdrop-filter: blur(24px);
    -webkit-backdrop-filter: blur(24px);
    transform: translateX(-102%);
    transition: transform 0.26s;
    display: flex;
    flex-direction: column;
    box-shadow: 0 0 80px -20px rgba(0, 0, 0, 0.9);
    padding-bottom: env(safe-area-inset-bottom);
  }
  .mav-drawer.on { transform: translateX(0); }

  .mav-drawer-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 16px 16px 12px;
  }
  .mav-brand { display: flex; align-items: center; gap: 10px; }
  .mav-brand-mark {
    width: 32px;
    height: 32px;
    border-radius: 9px;
    display: grid;
    place-items: center;
    background: linear-gradient(150deg, var(--a2-amber), #c47a10);
    color: var(--a2-amber-ink);
  }
  .mav-brand-name { font-weight: 700; letter-spacing: -0.02em; font-size: 14px; color: var(--a2-text); }
  .mav-brand-sub {
    font-family: var(--a2-font-mono);
    font-size: 9px;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    color: var(--a2-text-dim);
  }

  .mav-drawer-body {
    overflow-y: auto;
    padding: 4px 10px 18px;
    flex: 1 1 auto;
    overscroll-behavior: contain;
  }
  .mav-nav-group { padding: 10px 0 4px; }
  .mav-nav-label {
    font-family: var(--a2-font-mono);
    font-size: 9px;
    letter-spacing: 0.18em;
    text-transform: uppercase;
    color: var(--a2-text-dim);
    padding: 0 10px 7px;
  }
  .mav-nav-item {
    display: flex;
    align-items: center;
    gap: 11px;
    width: 100%;
    padding: 10px;
    border-radius: 10px;
    color: var(--a2-text-muted);
    font-size: 13.5px;
    text-align: left;
    text-decoration: none;
    transition: background 0.14s, color 0.14s;
  }
  .mav-nav-item:hover { background: rgba(255, 246, 235, 0.05); color: var(--a2-text); }
  .mav-nav-item.on {
    background: var(--a2-amber-soft);
    color: var(--a2-amber);
    font-weight: 600;
  }
  .mav-nav-item :global(svg) { flex: 0 0 auto; }
  .mav-badge {
    margin-left: auto;
    font-family: var(--a2-font-mono);
    font-size: 9.5px;
    padding: 2px 6px;
    border-radius: 6px;
    background: rgba(255, 246, 235, 0.07);
    color: var(--a2-text-dim);
  }
  .mav-ext { margin-left: auto; color: var(--a2-text-dim); }

  /* ── Icon button (reusable in drawer head) ───────────── */
  .mav-icon-btn {
    width: 32px;
    height: 32px;
    border-radius: 9px;
    display: grid;
    place-items: center;
    background: var(--a2-surface-2);
    border: 1px solid var(--a2-border);
    color: var(--a2-text-muted);
    cursor: pointer;
    transition: all 0.15s;
  }
  .mav-icon-btn:hover {
    color: var(--a2-text);
    border-color: var(--a2-border-strong);
    background: var(--a2-surface-3);
  }

  /* ── Main content ────────────────────────────────────── */
  .mav-main {
    max-width: 1080px;
    margin: 0 auto;
    padding: clamp(16px, 3vw, 26px);
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
</style>
