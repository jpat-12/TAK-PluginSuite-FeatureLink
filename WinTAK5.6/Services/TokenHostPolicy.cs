using System;
using System.Collections.Generic;

namespace FeatureLink.Services
{
    /// <summary>
    /// Decides which hosts may receive the operator's ArcGIS access token. Same rules as the
    /// ATAK and TAKX builds' <c>TokenHostPolicy</c>.
    ///
    /// A layer URL can arrive in a ".featurelinkshare" file from another TAK user, so its host
    /// is chosen by whoever wrote that file. The token is only sent, over https and with no
    /// user-info in the URL, to:
    ///  • the host of the portal the operator signed in to;
    ///  • an arcgis.com host, when that portal is ArcGIS Online (sign-in happens at
    ///    www.arcgis.com or &lt;org&gt;.maps.arcgis.com, hosted layers live on services*.arcgis.com);
    ///  • a host the operator approved by name.
    /// </summary>
    public static class TokenHostPolicy
    {
        private const string ArcGisOnline = "arcgis.com";

        /// <summary>Lower-case host of <paramref name="url"/> (any scheme), or null.</summary>
        public static string HostOf(string url)
        {
            if (string.IsNullOrWhiteSpace(url)) return null;
            Uri uri;
            if (!Uri.TryCreate(url.Trim(), UriKind.Absolute, out uri)) return null;
            string host = (uri.Host ?? string.Empty).ToLowerInvariant().TrimEnd('.');
            return host.Length == 0 ? null : host;
        }

        /// <summary>Host of <paramref name="url"/> if a token could ever be sent there:
        /// https only and no <c>user@</c> part. Null otherwise.</summary>
        public static string TokenHostOf(string url)
        {
            if (string.IsNullOrWhiteSpace(url)) return null;
            Uri uri;
            if (!Uri.TryCreate(url.Trim(), UriKind.Absolute, out uri)) return null;
            if (!string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase)) return null;
            if (!string.IsNullOrEmpty(uri.UserInfo)) return null;
            return HostOf(url);
        }

        public static bool IsArcGisOnline(string host) =>
            host != null && (host == ArcGisOnline || host.EndsWith("." + ArcGisOnline, StringComparison.Ordinal));

        /// <summary>True when the token may go to <paramref name="host"/> without asking.</summary>
        public static bool IsTrustedHost(string host, string portalUrl)
        {
            if (host == null) return false;
            string portal = HostOf(portalUrl);
            if (portal == null) return false;
            if (host == portal) return true;
            return IsArcGisOnline(portal) && IsArcGisOnline(host);
        }

        /// <summary>True when the token may be attached to a request for <paramref name="targetUrl"/>.</summary>
        public static bool Allows(string targetUrl, string portalUrl, ICollection<string> approvedHosts)
        {
            string target = TokenHostOf(targetUrl);
            if (target == null) return false;
            if (IsTrustedHost(target, portalUrl)) return true;
            return approvedHosts != null && approvedHosts.Contains(target);
        }
    }
}
