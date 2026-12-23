using System;
using System.Windows;

namespace FeatureLink.Services
{
    /// <summary>
    /// The plugin's modal-dialog boundary.
    ///
    /// Two reasons this exists rather than <c>MessageBox.Show</c> calls scattered through the view
    /// model: (1) a direct <c>MessageBox.Show</c> from a view model blocks any headless test run
    /// outright, which is part of why the WinTAK tree had zero tests; (2) C-02 needs one auditable
    /// place where a network peer's layer share is accepted or refused.
    ///
    /// The hooks are settable so a test can drive the accept/decline branches deterministically.
    /// In production they are the real WPF dialogs.
    /// </summary>
    public static class DialogService
    {
        /// <summary>Yes/No confirmation. Replaceable for tests.</summary>
        public static Func<string, string, bool> ConfirmHandler { get; set; } = DefaultConfirm;

        /// <summary>Informational notice — no question, one button. Replaceable for tests.</summary>
        public static Action<string, string> InformHandler { get; set; } = DefaultInform;

        /// <summary>Accept/decline prompt for an inbound layer share. Replaceable for tests.</summary>
        public static Func<ShareImportRequest, bool> ShareImportHandler { get; set; } = DefaultShareImport;

        /// <summary>Yes, No or Cancel (null). Replaceable for tests.</summary>
        public static Func<string, string, bool?> ChooseHandler { get; set; } = DefaultChoose;

        public static bool? Choose(string message, string caption) => ChooseHandler(message, caption);

        private static bool? DefaultChoose(string message, string caption)
        {
            switch (MessageBox.Show(message, caption, MessageBoxButton.YesNoCancel, MessageBoxImage.Question))
            {
                case MessageBoxResult.Yes: return true;
                case MessageBoxResult.No: return false;
                default: return null;
            }
        }

        public static bool Confirm(string message, string caption) => ConfirmHandler(message, caption);

        /// <summary>Tells the operator something and offers no choice. Distinct from
        /// <see cref="Confirm"/> because a refusal ("this layer is too large to plot") is not a
        /// question, and putting Yes/No buttons on a statement invites the operator to answer one
        /// that was never asked.</summary>
        public static void Inform(string message, string caption) => InformHandler(message, caption);

        /// <summary>Describes an inbound ".featurelinkshare" for the consent prompt.</summary>
        public sealed class ShareImportRequest
        {
            public string SourceFileName { get; set; }
            public string LayerName { get; set; }
            public string TargetUrl { get; set; }
            public bool IsPrivate { get; set; }
            public bool HasDisplayConfig { get; set; }
            /// <summary>Host that would receive the operator's ArcGIS sign-in token (private
            /// layers only); null when no token would be sent.</summary>
            public string TokenHost { get; set; }
            /// <summary>Host of the portal the operator is signed in to, for comparison.</summary>
            public string PortalHost { get; set; }
            /// <summary>True when <see cref="TokenHost"/> is the signed-in portal (or the
            /// arcgis.com family for an ArcGIS Online session).</summary>
            public bool TokenHostIsPortal { get; set; }
        }

        /// <summary>
        /// C-02: a received share used to be auto-added and auto-downloaded with no prompt at all,
        /// so any peer who could send a Mission Package could inject arbitrary markers into
        /// another operator's common operational picture without interaction — and drive an
        /// outbound HTTP request to a URL of their choosing while doing it.
        ///
        /// The prompt names the source file <b>and</b> the exact URL that will be contacted, since
        /// the URL is the part that actually carries risk and the part a peer controls.
        /// </summary>
        public static bool ConfirmShareImport(string sourceFileName, string layerName, string targetUrl,
            bool isPrivate, bool hasDisplayConfig, string portalUrl = null)
        {
            string tokenHost = isPrivate ? TokenHostPolicy.TokenHostOf(targetUrl) : null;
            return ShareImportHandler(new ShareImportRequest
            {
                SourceFileName = sourceFileName,
                LayerName = layerName,
                TargetUrl = targetUrl,
                IsPrivate = isPrivate,
                HasDisplayConfig = hasDisplayConfig,
                TokenHost = tokenHost,
                PortalHost = TokenHostPolicy.HostOf(portalUrl),
                TokenHostIsPortal = tokenHost != null && TokenHostPolicy.IsTrustedHost(tokenHost, portalUrl),
            });
        }

        /// <summary>The sharing/sign-in paragraph of the share prompt: says whether the operator's
        /// ArcGIS token will be sent, and names the host that would receive it.</summary>
        public static string DescribeTokenUse(ShareImportRequest request)
        {
            if (request == null || !request.IsPrivate)
                return "Sharing: public — your ArcGIS sign-in is not sent.";
            if (request.TokenHost == null)
                return "Sharing: private — but this URL is not https, so your ArcGIS sign-in will NOT be sent "
                    + "and the layer will probably fail to load.";
            if (request.TokenHostIsPortal)
                return "Sharing: private — accepting will send your ArcGIS sign-in token to "
                    + request.TokenHost + " (your signed-in portal) each time this layer syncs.";
            return "WARNING — Sharing: private. Accepting will send your ArcGIS sign-in token to "
                + request.TokenHost + " each time this layer syncs. That is NOT the ArcGIS portal you "
                + "signed in to (" + (request.PortalHost ?? "unknown") + "). Whoever runs "
                + request.TokenHost + " could use your sign-in to act as you in ArcGIS.";
        }

        private static bool DefaultConfirm(string message, string caption)
        {
            return MessageBox.Show(message, caption, MessageBoxButton.YesNo, MessageBoxImage.Question)
                == MessageBoxResult.Yes;
        }

        private static void DefaultInform(string message, string caption)
        {
            MessageBox.Show(message, caption, MessageBoxButton.OK, MessageBoxImage.Information);
        }

        private static bool DefaultShareImport(ShareImportRequest request)
        {
            string message =
                "Another TAK user has sent you a FeatureLink layer.\n\n"
                + "Received file:\n    " + (request.SourceFileName ?? "(unknown)") + "\n\n"
                + "Layer name:\n    " + (request.LayerName ?? "(none supplied)") + "\n\n"
                + "Accepting will contact this URL and add its features to your map:\n    "
                + (request.TargetUrl ?? "(none)") + "\n\n"
                + DescribeTokenUse(request)
                + "\nDisplay styling included: " + (request.HasDisplayConfig ? "yes" : "no") + "\n\n"
                + "Only accept this if you recognise the sender and the URL above.\n\n"
                + (request.IsPrivate && request.TokenHost != null
                    ? "Add this layer and send your ArcGIS sign-in to " + request.TokenHost + "?"
                    : "Add this layer?");

            // MessageBoxResult.No is the default button so a distracted Enter/space press declines
            // rather than accepts.
            return MessageBox.Show(message, "Accept shared FeatureLink layer?",
                MessageBoxButton.YesNo, MessageBoxImage.Warning, MessageBoxResult.No) == MessageBoxResult.Yes;
        }
    }
}
