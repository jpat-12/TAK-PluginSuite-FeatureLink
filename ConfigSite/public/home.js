/* The home page: lists configs and handles adding to a device, sharing and deleting. */
(function () {
  'use strict';

  const VERSION = '2.12.17';   // must equal versions/configsite

  const $ = (id) => document.getElementById(id);
  const links = window.FeatureLinkLinks;
  let me = {};

  function csrfToken() {
    const m = document.cookie.match(/(?:^|;\s*)fl_csrf=([^;]*)/);
    return m ? decodeURIComponent(m[1]) : '';
  }

  async function api(path, { method = 'GET', body } = {}) {
    const headers = method === 'GET' ? {} : { 'X-FeatureLink-CSRF': csrfToken() };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let r;
    try {
      r = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch {
      throw new Error("Couldn't reach FeatureLink. Check your connection and try again.");
    }
    if (r.status === 401) {
      location.href = '/auth/login?to=/';
      throw new Error('Signing in again…');
    }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'Something went wrong. Try again.');
    return data;
  }

  // Text always goes in as text nodes: config and group names are written by other users.
  function el(tag, props, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter((c) => c != null));
    return node;
  }

  function button(label, onClick) {
    const b = el('button', { type: 'button', className: 'btn', textContent: label });
    b.addEventListener('click', onClick);
    return b;
  }

  function sharingText(sharing) {
    if (sharing.everyone) return 'Shared with everyone';
    if (sharing.groups.length > 2) return `Shared with ${sharing.groups.length} groups`;
    if (sharing.groups.length) return `Shared with ${sharing.groups.join(' and ')}`;
    return 'Private';
  }

  // Tells admins when a newer version of this site is out. Reads the version list of the latest FeatureLink
  // release (VERSIONING.md section 4). The request holds nothing about the user. Offline, nothing is shown.
  async function showUpdate() {
    const repo = 'jpat-12/TAK-PluginSuite-FeatureLink';
    try {
      const r = await fetch(`https://api.github.com/repos/${repo}/releases/latest`);
      const newest = r.ok && (await r.text()).match(/`configsite (\d+\.\d+\.\d+)`/)?.[1];
      if (!newest || newest.localeCompare(VERSION, 'en', { numeric: true }) <= 0) return;
      $('update-link').textContent = `FeatureLink ${newest} is out for this site. You have ${VERSION}. See what changed.`;
      $('update-link').href = `https://github.com/${repo}/releases/latest`;
      $('update').hidden = false;
    } catch { /* offline or blocked */ }
  }

  const date = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '');

  function row(c, { mine = false, owner = null } = {}) {
    const locked = !!c.sharing && (c.sharing.everyone || c.sharing.groups.length > 0) && !me.isAdmin;
    const facts = [
      owner && `Made by ${owner}`,
      c.sharing && sharingText(c.sharing),
      !c.live && 'From a file, so devices can’t load it',
      c.updatedAt && `Updated ${date(c.updatedAt)}`,
    ].filter(Boolean);

    const actions = el('div', { className: 'actions' });
    if (c.live) actions.append(button('Add to device', () => openDevice(c)));
    const editable = c.sharing && !locked;
    actions.append(el('a', {
      className: 'btn',
      href: `/configurator?load=${encodeURIComponent(c.id)}`,
      textContent: editable ? 'Edit' : 'Make my own copy',
    }));
    if (me.isAdmin && c.sharing && c.live) actions.append(button('Share', () => openShare(c)));
    if (editable && (mine || me.isAdmin)) actions.append(button('Delete', () => openDelete(c)));

    return el('li', { className: 'row' },
      el('div', {},
        el('div', { className: 'name', textContent: c.name }),
        el('div', { className: 'meta', textContent: facts.join(' · ') })),
      actions);
  }

  function fill(listId, rows, emptyText) {
    $(listId).replaceChildren(...(rows.length ? rows : [el('li', { className: 'empty', textContent: emptyText })]));
  }

  async function load() {
    const [managed, usable] = await Promise.all([
      api('/api/featurelink/admin/datasets'),
      api('/api/featurelink/configs'),
    ]);
    const mineIds = new Set(usable.configs.filter((c) => c.mine).map((c) => c.id));
    const full = managed.datasets.map((d) => ({
      id: d.id, name: d.name, live: d.has_export, updatedAt: d.updated_at, sharing: d.sharing, owner: d.created_by,
    }));
    // An admin manages every config, so the ones shared with them carry the full details too.
    const byId = new Map(full.map((c) => [c.id, c]));
    const shared = usable.configs.filter((c) => !c.mine).map((c) => byId.get(c.id)
      || { id: c.id, name: c.name, live: c.hasLiveLayer, updatedAt: c.updatedAt });
    const sharedIds = new Set(shared.map((c) => c.id));
    const others = full.filter((c) => !mineIds.has(c.id) && !sharedIds.has(c.id));

    fill('mine', full.filter((c) => mineIds.has(c.id)).map((c) => row(c, { mine: true })),
      me.canEditDisplay ? 'Nothing here yet. Choose Add layer to set up your first one.' : 'Only admins can set up layers on this server.');
    $('shared-section').hidden = !shared.length;
    fill('shared', shared.map((c) => row(c, { owner: c.owner })), '');
    $('others-section').hidden = !others.length;
    fill('others', others.map((c) => row(c, { owner: c.owner || 'someone unknown' })), '');
  }

  function say(text) { $('status').textContent = text; }

  document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));

  // ── Add to device ─────────────────────────────────────────────────────────
  let deviceRequest = 0;

  async function openDevice(c) {
    const request = ++deviceRequest;
    $('device-title').textContent = c.name;
    $('device-status').textContent = 'Loading…';
    $('device-body').hidden = true;
    $('next-step').textContent = '';
    $('device-dialog').showModal();
    let config;
    try {
      config = await api(`/api/featurelink/configs/${encodeURIComponent(c.id)}/download`);
    } catch (e) {
      if (request === deviceRequest) $('device-status').textContent = e.message;
      return;
    }
    if (request !== deviceRequest) return;
    $('device-status').textContent = '';
    $('device-body').hidden = false;
    $('open-atak').href = `featurelink://import?config=${encodeURIComponent(JSON.stringify(config))}`;
    drawQr(config);

    const apps = links.DESKTOP_CLIENTS.map((client) => {
      const a = el('a', { className: 'btn', textContent: client.label, title: client.title, href: links.shareDownloadUrl(c.id) });
      a.addEventListener('click', () => { $('next-step').textContent = `Download started. ${client.nextStep}`; });
      return a;
    });
    const cloudtak = me.cloudtakUrl && links.cloudtakImportUrl(me.cloudtakUrl, config);
    if (cloudtak) apps.push(el('a', { className: 'btn', textContent: 'Open in CloudTAK', href: cloudtak, target: '_blank', rel: 'noopener' }));
    apps.push(el('a', { className: 'btn', textContent: 'Download file', href: `/api/featurelink/configs/${encodeURIComponent(c.id)}/download` }));
    $('other-apps').replaceChildren(...apps);
  }

  function drawQr(config) {
    const qr = links.configQrPayload(config);
    $('qr').replaceChildren();
    if (!qr.fits) {
      $('qr-note').textContent = 'This layer has too many settings for a QR code. Use Download file and import it in the plugin.';
      return;
    }
    $('qr-note').textContent = 'Anyone who scans or photographs this code gets this setup, including the layer address.';
    const canvas = el('canvas', {});
    $('qr').append(canvas);
    window.QRCode.toCanvas(canvas, qr.text, { width: 260, margin: 2, errorCorrectionLevel: 'L' }, (err) => {
      if (err) $('qr-note').textContent = 'The QR code could not be drawn. Use Download file.';
    });
  }

  // ── Sharing (admins) ──────────────────────────────────────────────────────
  let sharing = null; // { config, groups }

  function renderGroups() {
    $('group-chips').replaceChildren(...sharing.groups.map((g) => {
      const x = el('button', { type: 'button', textContent: '×' });
      x.setAttribute('aria-label', `Remove ${g}`);
      x.addEventListener('click', () => { sharing.groups = sharing.groups.filter((n) => n !== g); renderGroups(); });
      return el('li', {}, g, x);
    }));
  }

  function addGroup() {
    const name = $('group-input').value.trim();
    if (name && !sharing.groups.includes(name)) sharing.groups.push(name);
    $('group-input').value = '';
    renderGroups();
  }

  const chosen = () => $('share-form').elements.who.value;
  const showGroups = () => { $('groups-box').hidden = chosen() !== 'groups'; };

  function openShare(c) {
    sharing = { config: c, groups: [...c.sharing.groups] };
    $('share-title').textContent = `Share ${c.name}`;
    $('share-error').textContent = '';
    $('group-input').value = '';
    $('share-form').elements.who.value = c.sharing.everyone ? 'everyone' : c.sharing.groups.length ? 'groups' : 'private';
    showGroups();
    renderGroups();
    $('share-dialog').showModal();
    api('/api/featurelink/share-groups')
      .then((d) => $('group-options').replaceChildren(...d.groups.map((g) => el('option', { value: g }))))
      .catch(() => { /* suggestions only */ });
  }

  $('share-form').addEventListener('change', showGroups);
  $('group-add').addEventListener('click', addGroup);
  $('group-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); addGroup(); }
  });
  $('share-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (chosen() === 'groups') addGroup();
    if (chosen() === 'groups' && !sharing.groups.length) {
      $('share-error').textContent = 'Add at least one group.';
      return;
    }
    const body = { everyone: chosen() === 'everyone', groups: chosen() === 'groups' ? sharing.groups : [] };
    try {
      await api(`/api/featurelink/admin/datasets/${encodeURIComponent(sharing.config.id)}/sharing`, { method: 'PUT', body });
      $('share-dialog').close();
      say(`${sharing.config.name}: ${sharingText(body)}.`);
      await load();
    } catch (err) {
      $('share-error').textContent = err.message;
    }
  });

  // ── Delete ────────────────────────────────────────────────────────────────
  let deleting = null;

  function openDelete(c) {
    deleting = c;
    $('delete-title').textContent = `Delete ${c.name}?`;
    $('delete-error').textContent = '';
    $('delete-dialog').showModal();
  }

  $('delete-confirm').addEventListener('click', async () => {
    try {
      await api(`/api/featurelink/admin/datasets/${encodeURIComponent(deleting.id)}`, { method: 'DELETE' });
      $('delete-dialog').close();
      say(`${deleting.name} was deleted.`);
      await load();
    } catch (err) {
      $('delete-error').textContent = err.message;
    }
  });

  $('sign-out').addEventListener('click', async () => {
    try {
      const { next } = await api('/auth/logout', { method: 'POST' });
      location.href = next;
    } catch (err) {
      say(err.message);
    }
  });

  (async function start() {
    try {
      me = await api('/api/featurelink/configs/capabilities');
      $('who-name').textContent = me.displayName;
      $('who-admin').hidden = !me.isAdmin;
      if (me.isAdmin) showUpdate();
      $('new-config').hidden = !me.canEditDisplay;
      await load();
    } catch (err) {
      say(err.message);
    }
  })();
})();
