using System;
using System.IO;

namespace FeatureLink.Services
{
    /// <summary>
    /// The receiving end of TAK Portal's per-layer handoff on WinTAK (T-617).
    ///
    /// <para>TAK Portal's FeatureLink page gives each configured layer an "Open in ATAK" link,
    /// <c>featurelink://import?config=&lt;URL-encoded JSON&gt;</c>, which Android routes to the
    /// plugin. WinTAK has no equivalent: there is no way for a <c>featurelink://</c> protocol
    /// handler to reach the WinTAK session that is already running (see README, "Deep-link import
    /// from TAK Portal"), so a registered handler would only start a second WinTAK. The plugin
    /// accepts the same config two other ways instead, and this class holds the parts of both that
    /// can be tested without WinTAK:</para>
    /// <list type="bullet">
    /// <item>the <c>featurelink://import</c> link itself, pasted into Add Layer
    /// (<see cref="TryDecode"/>);</item>
    /// <item>a <c>.featurelinkshare</c> file arriving in the operator's Downloads folder, which is
    /// what a browser saves when a TAK Portal "Open in WinTAK" button downloads the config under
    /// that extension (<see cref="IsHandoffFile"/>). Every such file is shown to the operator for
    /// approval before anything is added.</item>
    /// </list>
    /// </summary>
    public static class ImportLink
    {
        /// <summary>The scheme and host TAK Portal's "Open in ATAK" link uses.</summary>
        public const string Prefix = "featurelink://import";

        /// <summary>Extension of a FeatureLink layer share / handoff file.</summary>
        public const string FileExtension = ".featurelinkshare";

        /// <summary>Largest link accepted. A display config with a big unique-value palette is
        /// tens of kilobytes; anything far beyond that is not a config.</summary>
        public const int MaxLinkLength = 512 * 1024;

        /// <summary>True when the text is (or starts as) a FeatureLink import link.</summary>
        public static bool IsImportLink(string text)
        {
            return text != null
                && text.TrimStart().StartsWith(Prefix, StringComparison.OrdinalIgnoreCase);
        }

        /// <summary>
        /// Extracts the config JSON from a <c>featurelink://import?config=…</c> link. Returns false
        /// with a reason the operator can act on when the text is not such a link or carries no
        /// usable config. The JSON is only unwrapped here; it is parsed and checked by the same
        /// code that reads a received share file.
        /// </summary>
        public static bool TryDecode(string text, out string json, out string error)
        {
            json = null;
            error = null;

            if (!IsImportLink(text))
            {
                error = "Not a FeatureLink import link.";
                return false;
            }

            string link = text.Trim();
            if (link.Length > MaxLinkLength)
            {
                error = "That link is too large to be a FeatureLink config.";
                return false;
            }

            int q = link.IndexOf('?');
            if (q < 0)
            {
                error = "The link has no config in it.";
                return false;
            }

            string query = link.Substring(q + 1);
            int hash = query.IndexOf('#');
            if (hash >= 0) query = query.Substring(0, hash);

            string encoded = null;
            foreach (string pair in query.Split('&'))
            {
                int eq = pair.IndexOf('=');
                string key = eq < 0 ? pair : pair.Substring(0, eq);
                if (!string.Equals(key, "config", StringComparison.Ordinal)) continue;
                encoded = eq < 0 ? string.Empty : pair.Substring(eq + 1);
                break;
            }

            if (string.IsNullOrEmpty(encoded))
            {
                error = "The link has no config in it.";
                return false;
            }

            string decoded;
            try
            {
                // encodeURIComponent never emits '+', so a literal '+' can only be form-encoding
                // for a space from some other producer.
                decoded = Uri.UnescapeDataString(encoded.Replace('+', ' ')).Trim();
            }
            catch (Exception)
            {
                error = "The link's config could not be decoded.";
                return false;
            }

            if (!decoded.StartsWith("{", StringComparison.Ordinal))
            {
                error = "The link's config is not a FeatureLink config.";
                return false;
            }

            json = decoded;
            return true;
        }

        /// <summary>True for a finished <c>.featurelinkshare</c> file. A browser's in-progress
        /// download carries its own extension (<c>.crdownload</c>, <c>.part</c>, <c>.tmp</c>) and
        /// is renamed when complete, which is when it should be picked up.</summary>
        public static bool IsHandoffFile(string path)
        {
            if (string.IsNullOrEmpty(path)) return false;
            string ext;
            try { ext = Path.GetExtension(path); }
            catch (ArgumentException) { return false; }
            return string.Equals(ext, FileExtension, StringComparison.OrdinalIgnoreCase);
        }
    }
}
