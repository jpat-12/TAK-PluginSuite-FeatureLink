/*
 * FeatureLink hand-off helpers shared by the FeatureLink site's pages and TAK Portal's
 * Onboarding -> FeatureLink page (TAKPortal/assets/featurelink/ holds the same file).
 *
 *   cloudtakImportUrl(base, config)  T-607 "Open in CloudTAK": a link that opens CloudTAK and
 *                                    offers the config to the FeatureLink plugin there.
 *   configQrPayload(config)          T-630 "Config QR": the exact text a config QR carries.
 *   DESKTOP_CLIENTS, shareDownloadUrl(id), shareFileName(name)
 *                                    T-53 "Open in TAKX" / "Open in WinTAK".
 *
 * Neither desktop client can be opened from a web link, so both buttons download the config as a
 * .featurelinkshare file and then say what happens next. TAKX opens the file by hand (Add Layer ->
 * Open file); the WinTAK 5.6 plugin watches the Downloads folder and asks before adding it. WinTAK
 * is in long-term support, so TAKX is listed first.
 *
 * Contract with the CloudTAK plugin (CloudTAK/plugin/lib/portalHandoff.ts):
 *   <cloudtak base>/#featurelink-import=<base64url(UTF-8 JSON of the plugin-ready config)>
 * The config rides in the URL FRAGMENT, which browsers never send to a server, so it does not
 * end up in CloudTAK's or a proxy's access logs and cannot overflow nginx's request-line limit.
 * The plugin asks the operator before it applies anything it receives this way.
 *
 * Plain ES5-compatible script with no dependencies; it attaches one global, FeatureLinkLinks.
 */
(function (root) {
  'use strict';

  var FRAGMENT_KEY = 'featurelink-import';

  // Same conservative byte budget as the configurator's own QR section (binary mode, EC level L).
  var QR_BYTE_LIMIT = 2900;

  var SHARE_EXTENSION = '.featurelinkshare';

  // In display order: TAKX is the recommended desktop client.
  var DESKTOP_CLIENTS = [
    {
      id: 'takx',
      label: 'Open in TAKX',
      legacy: false,
      title: 'Download this config for the FeatureLink plugin in TAKX, then open it there with + Add Layer > Open file…',
      nextStep: 'In TAKX, open FeatureLink > Layers > + Add Layer > Open file… and pick the file from your Downloads folder.',
    },
    {
      id: 'wintak',
      label: 'Open in WinTAK',
      legacy: true,
      title: 'TAKX 5.8 is recommended for new set-ups; WinTAK is in long-term support. Downloads this config for the FeatureLink plugin in WinTAK 5.6',
      nextStep: 'If FeatureLink is open in WinTAK 5.6 on this computer, it asks before adding the layer. TAKX 5.8 is recommended for new set-ups; WinTAK is in long-term support.',
    },
  ];

  /** Portal URL that serves a saved config as a .featurelinkshare download. */
  function shareDownloadUrl(id) {
    return '/api/featurelink/configs/' + encodeURIComponent(id) + '/download?as=featurelinkshare';
  }

  /** File name for a config that is not saved yet; same rule as the server's download name. */
  function shareFileName(name) {
    return String(name || 'config').replace(/[^a-zA-Z0-9._-]/g, '_') + SHARE_EXTENSION;
  }

  function utf8Bytes(text) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text);
    // Fallback for very old engines: percent-encode, then collapse each %XX to one byte.
    var bin = unescape(encodeURIComponent(text));
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function base64url(bytes) {
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    var b64 = typeof btoa === 'function' ? btoa(bin) : Buffer.from(bin, 'binary').toString('base64');
    return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  /** Only https bases are accepted; the server already normalises, this is the second check. */
  function normaliseBase(base) {
    if (typeof base !== 'string' || !/^https:\/\/[^\s#?]+$/i.test(base)) return null;
    return base.replace(/\/+$/, '');
  }

  /**
   * @param {string} base     CloudTAK base URL from /api/featurelink/configs/capabilities
   * @param {object} config   plugin-ready config (exported_config / buildUrlConfigExport())
   * @returns {string|null}   null when the base is unusable or the config has no layer URL
   */
  function cloudtakImportUrl(base, config) {
    var b = normaliseBase(base);
    if (!b || !config || typeof config !== 'object' || typeof config.url !== 'string' || !config.url) return null;
    return b + '/#' + FRAGMENT_KEY + '=' + base64url(utf8Bytes(JSON.stringify(config)));
  }

  /**
   * @returns {{text: string, bytes: number, fits: boolean}} the QR text and whether it fits
   */
  function configQrPayload(config) {
    var text = JSON.stringify(config);
    var bytes = utf8Bytes(text).length;
    return { text: text, bytes: bytes, fits: bytes <= QR_BYTE_LIMIT };
  }

  root.FeatureLinkLinks = {
    FRAGMENT_KEY: FRAGMENT_KEY,
    QR_BYTE_LIMIT: QR_BYTE_LIMIT,
    cloudtakImportUrl: cloudtakImportUrl,
    configQrPayload: configQrPayload,
    DESKTOP_CLIENTS: DESKTOP_CLIENTS,
    shareDownloadUrl: shareDownloadUrl,
    shareFileName: shareFileName,
  };
})(typeof window !== 'undefined' ? window : globalThis);
