/*
 * FeatureLink hand-off helpers shared by the Display Configurator and the two portal pages
 * (Administration -> FeatureLink Configs, Onboarding -> FeatureLink).
 *
 *   cloudtakImportUrl(base, config)  T-607 "Open in CloudTAK": a link that opens CloudTAK and
 *                                    offers the config to the FeatureLink plugin there.
 *   configQrPayload(config)          T-630 "Config QR": the exact text a config QR carries.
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
  };
})(typeof window !== 'undefined' ? window : globalThis);
