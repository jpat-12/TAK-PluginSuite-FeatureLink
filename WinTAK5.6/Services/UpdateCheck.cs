using System;
using System.Net.Http;
using System.Reflection;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace FeatureLink.Services
{
    /// <summary>
    /// Looks for a newer release of this app on GitHub (VERSIONING.md section 4). Each app has its
    /// own release tags, <c>wintak5.6-v2.12.14</c>. The request holds nothing about the user.
    /// </summary>
    public sealed class UpdateCheck
    {
        private const string Repo = "jpat-12/TAK-PluginSuite-FeatureLink";

        /// <summary>For example <c>wintak5.6</c>.</summary>
        public string App { get; private set; }
        public string Installed { get; private set; }
        public string Newer { get; private set; }

        public string ReleaseUrl => $"https://github.com/{Repo}/releases/tag/{App}-v{Newer}";
        public string Message => $"FeatureLink {Newer} is out for WinTAK {App.Replace("wintak", "")}. You have {Installed}.";

        /// <summary>Reads the app and version from "2.12.14+wintak5.6.0.151" (AssemblyInfo.cs).
        /// Null if the text looks different.</summary>
        public static UpdateCheck FromBuild(string informationalVersion)
        {
            var m = Regex.Match(informationalVersion ?? "", @"^(\d+\.\d+\.\d+)\+(wintak\d+\.\d+)\.");
            return m.Success ? new UpdateCheck { Installed = m.Groups[1].Value, App = m.Groups[2].Value } : null;
        }

        /// <summary>The installed build with <see cref="Newer"/> filled in, or null if it is up to date.</summary>
        public static async Task<UpdateCheck> RunAsync(CancellationToken cancellationToken)
        {
            var check = FromBuild(typeof(UpdateCheck).Assembly
                .GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion);
            if (check == null) return null;
            using (var http = new HttpClient { Timeout = TimeSpan.FromSeconds(15), MaxResponseContentBufferSize = 1024 * 1024 })
            using (var request = new HttpRequestMessage(HttpMethod.Get,
                $"https://api.github.com/repos/{Repo}/git/matching-refs/tags/{check.App}-v"))
            {
                request.Headers.UserAgent.ParseAdd("FeatureLink");
                using (var response = await http.SendAsync(request, cancellationToken).ConfigureAwait(false))
                {
                    response.EnsureSuccessStatusCode();
                    return check.ReadTags(await response.Content.ReadAsStringAsync().ConfigureAwait(false)) ? check : null;
                }
            }
        }

        /// <summary>Sets <see cref="Newer"/> to the highest version in GitHub's answer. False if none
        /// is newer than the installed one.</summary>
        public bool ReadTags(string tags)
        {
            var best = Version.Parse(Installed);
            foreach (Match m in Regex.Matches(tags, "\"refs/tags/" + Regex.Escape(App) + @"-v(\d{1,6}\.\d{1,6}\.\d{1,6})"""))
            {
                var found = Version.Parse(m.Groups[1].Value);
                if (found <= best) continue;
                best = found;
                Newer = best.ToString(3);
            }
            return Newer != null;
        }
    }
}
