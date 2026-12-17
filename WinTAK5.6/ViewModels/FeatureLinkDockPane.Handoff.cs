using System;
using System.Collections.Concurrent;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using FeatureLink.Services;

namespace FeatureLink.ViewModels
{
    /// <summary>
    /// T-617: receiving a layer config handed off from TAK Portal ("Open in WinTAK").
    ///
    /// <para>Two routes, both ending in the same <c>ImportFeatureLinkShareAsync</c> a received
    /// Mission Package share uses, so a handed-off config is parsed, URL-checked and (from the
    /// Downloads folder) consent-prompted exactly like one:</para>
    /// <list type="bullet">
    /// <item>a TAK Portal <c>featurelink://import?config=…</c> link pasted into Add Layer;</item>
    /// <item>a <c>.featurelinkshare</c> file a browser saves into the operator's Downloads folder.
    /// A protocol handler cannot reach the running WinTAK (README), but a download can, and
    /// clicking a download button in the browser on the WinTAK machine is the same one-click
    /// handoff "Open in ATAK" gives on Android.</item>
    /// </list>
    /// <para>Kept in its own file so the handoff can be read without the 3,700-line pane.</para>
    /// </summary>
    public partial class FeatureLinkDockPane
    {
        private FileSystemWatcher _handoffWatcher;

        /// <summary>Paths already handled recently. A browser can raise Created and then Renamed
        /// (or several Changed) for one download; one prompt per file is the goal.</summary>
        private readonly ConcurrentDictionary<string, DateTime> _recentHandoffs =
            new ConcurrentDictionary<string, DateTime>(StringComparer.OrdinalIgnoreCase);

        private static readonly TimeSpan HandoffDedupWindow = TimeSpan.FromSeconds(30);

        /// <summary>Imports the config carried by a pasted <c>featurelink://import</c> link.</summary>
        private async Task ImportFromLinkAsync(string link)
        {
            string json, error;
            if (!ImportLink.TryDecode(link, out json, out error))
            {
                SetStatus("Cannot import that link: " + error);
                return;
            }

            // The share importer reads from a file (it is the Mission Package path), so the decoded
            // config is written to a private temp folder for the duration of the import. The file
            // name is what the import shows the operator as the source.
            string dir = Path.Combine(Path.GetTempPath(), "FeatureLink", Guid.NewGuid().ToString("N"));
            string path = Path.Combine(dir, "TAK Portal link" + ImportLink.FileExtension);
            try
            {
                Directory.CreateDirectory(dir);
                File.WriteAllText(path, json);
                // The operator pasted this link themselves, the same trust as a file they picked
                // with Upload Display Prefs.
                await ImportFeatureLinkShareAsync(path, requireConsent: false).ConfigureAwait(false);
                RunOnUi(() => NewPublicLayerUrl = string.Empty);
            }
            catch (Exception ex)
            {
                Log.Error("Could not import a pasted FeatureLink link.", ex);
                SetStatus("Could not import that link: " + ex.Message);
            }
            finally
            {
                try { Directory.Delete(dir, recursive: true); } catch { /* temp; best effort */ }
            }
        }

        private void StartHandoffWatcher()
        {
            string downloads = DownloadsFolder();
            if (string.IsNullOrEmpty(downloads) || !Directory.Exists(downloads))
            {
                Log.Info("No Downloads folder found; TAK Portal file handoff is off.");
                return;
            }

            try
            {
                _handoffWatcher = new FileSystemWatcher(downloads, "*" + ImportLink.FileExtension)
                {
                    IncludeSubdirectories = false,
                    NotifyFilter = NotifyFilters.FileName | NotifyFilters.LastWrite,
                    InternalBufferSize = 64 * 1024,
                };
                _handoffWatcher.Created += OnHandoffFile;
                _handoffWatcher.Renamed += OnHandoffFileRenamed;
                _handoffWatcher.Error += OnHandoffWatcherError;
                _handoffWatcher.EnableRaisingEvents = true;
                Log.Info("Watching the Downloads folder for FeatureLink handoff files.");
            }
            catch (Exception ex)
            {
                Log.Error("Could not watch the Downloads folder for FeatureLink handoff files.", ex);
            }
        }

        private void StopHandoffWatcher()
        {
            if (_handoffWatcher == null) return;
            _handoffWatcher.EnableRaisingEvents = false;
            _handoffWatcher.Created -= OnHandoffFile;
            _handoffWatcher.Renamed -= OnHandoffFileRenamed;
            _handoffWatcher.Error -= OnHandoffWatcherError;
            _handoffWatcher.Dispose();
            _handoffWatcher = null;
        }

        private void OnHandoffFile(object sender, FileSystemEventArgs e) => HandleHandoff(e?.FullPath);

        /// <summary>Browsers write to a temporary name and rename on completion; the rename to a
        /// <c>.featurelinkshare</c> name is the "download finished" signal.</summary>
        private void OnHandoffFileRenamed(object sender, RenamedEventArgs e) => HandleHandoff(e?.FullPath);

        private void HandleHandoff(string path)
        {
            if (!ImportLink.IsHandoffFile(path)) return;

            var now = DateTime.UtcNow;
            DateTime seen;
            if (_recentHandoffs.TryGetValue(path, out seen) && now - seen < HandoffDedupWindow) return;
            _recentHandoffs[path] = now;
            foreach (var kv in _recentHandoffs)
                if (now - kv.Value > HandoffDedupWindow) _recentHandoffs.TryRemove(kv.Key, out seen);

            Log.Info("FeatureLink handoff file arrived in Downloads: " + Path.GetFileName(path));
            // Anything can land in Downloads (a drive-by download included), so this always asks.
            RunGuarded(ImportFeatureLinkShareAsync(path, requireConsent: true), "TAK Portal handoff import");
        }

        private void OnHandoffWatcherError(object sender, ErrorEventArgs e)
        {
            Log.Error("Downloads watcher error — a FeatureLink handoff may have been missed.", e.GetException());
        }

        // ── Downloads folder ─────────────────────────────────────────────────────────────

        private static readonly Guid DownloadsFolderId = new Guid("374DE290-123F-4565-9164-39C4925E467B");

        [DllImport("shell32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
        private static extern int SHGetKnownFolderPath(
            [MarshalAs(UnmanagedType.LPStruct)] Guid rfid, uint dwFlags, IntPtr hToken, out IntPtr ppszPath);

        /// <summary>The operator's Downloads folder, honouring a relocated one (it is commonly
        /// moved to another drive or into OneDrive), falling back to %USERPROFILE%\Downloads.</summary>
        private static string DownloadsFolder()
        {
            IntPtr p = IntPtr.Zero;
            try
            {
                if (SHGetKnownFolderPath(DownloadsFolderId, 0, IntPtr.Zero, out p) == 0 && p != IntPtr.Zero)
                    return Marshal.PtrToStringUni(p);
            }
            catch (Exception ex)
            {
                Log.Warn("Could not resolve the Downloads folder: " + ex.Message);
            }
            finally
            {
                if (p != IntPtr.Zero) Marshal.FreeCoTaskMem(p);
            }
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads");
        }
    }
}
