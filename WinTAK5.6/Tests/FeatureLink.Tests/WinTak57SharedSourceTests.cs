using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using Xunit;

namespace FeatureLink.Tests
{
    /// <summary>
    /// C-17 guard. WinTAK 5.7 used to be a copy of 5.6 that fell behind without anyone noticing. It
    /// now builds the 5.6 files, and these tests fail if it stops doing that. Compiling 5.7 needs the
    /// licensed WinTAK DLLs, so CI can only check the project files.
    /// </summary>
    public class WinTak57SharedSourceTests
    {
        private static readonly string Dir56 = RepoLocator.Path0("WinTAK5.6");
        private static readonly string Dir57 = RepoLocator.Path0("WinTAK5.7");

        private static readonly string[] ItemTypes = { "Compile", "Page", "Resource" };

        private static XDocument Project(string dir) => XDocument.Load(Path.Combine(dir, "FeatureLink.csproj"));

        /// <summary>Files of one item type, as paths relative to WinTAK5.6 with wildcards expanded.</summary>
        private static List<string> Files(string dir, string itemType)
        {
            var files = new List<string>();
            foreach (var item in Project(dir).Descendants().Where(e => e.Name.LocalName == itemType))
            {
                string include = ((string)item.Attribute("Include")).Replace('\\', '/');
                if (include.EndsWith("Properties/AssemblyInfo.cs", StringComparison.Ordinal)) continue;
                string full = Path.Combine(dir, include);
                string folder = Path.GetFullPath(Path.GetDirectoryName(full));
                foreach (var f in Directory.GetFiles(folder, Path.GetFileName(full)))
                    files.Add(Path.GetRelativePath(Dir56, f).Replace('\\', '/'));
            }
            files.Sort(StringComparer.Ordinal);
            return files;
        }

        private static List<string> References(string dir) => Project(dir).Descendants()
            .Where(e => e.Name.LocalName == "Reference")
            .Select(e => (string)e.Attribute("Include"))
            .OrderBy(n => n, StringComparer.Ordinal).ToList();

        [Fact]
        public void BothProjects_BuildTheSameFiles()
        {
            foreach (var type in ItemTypes)
            {
                var expected = Files(Dir56, type);
                Assert.NotEmpty(expected);
                Assert.Equal(expected, Files(Dir57, type));
            }
        }

        [Fact]
        public void LinkedFiles_KeepTheir56Path()
        {
            // The XAML and the pack:// image addresses are looked up by this path at run time.
            foreach (var item in Project(Dir57).Descendants().Where(e => ItemTypes.Contains(e.Name.LocalName)))
            {
                string include = (string)item.Attribute("Include");
                if (!include.StartsWith(@"..\WinTAK5.6\", StringComparison.Ordinal)) continue;
                string folder = include.Substring(@"..\WinTAK5.6\".Length);
                folder = folder.Substring(0, folder.LastIndexOf('\\') + 1);
                Assert.Equal(folder + "%(Filename)%(Extension)", (string)item.Attribute("Link"));
            }
        }

        [Fact]
        public void BothProjects_ReferenceTheSameAssemblies() =>
            Assert.Equal(References(Dir56), References(Dir57));

        [Fact]
        public void WinTak57Folder_HoldsNoPluginSourceOfItsOwn()
        {
            var skip = new[] { "bin", "obj", "libs", "packages", ".vs" };
            var own = Directory.GetFiles(Dir57, "*", SearchOption.AllDirectories)
                .Select(f => Path.GetRelativePath(Dir57, f).Replace('\\', '/'))
                .Where(f => !skip.Contains(f.Split('/')[0]))
                .Where(f => f.EndsWith(".cs", StringComparison.Ordinal)
                            || f.EndsWith(".xaml", StringComparison.Ordinal)
                            || f.EndsWith(".png", StringComparison.Ordinal))
                .ToList();
            Assert.Equal(new[] { "Properties/AssemblyInfo.cs" }, own);
        }

        [Theory]
        [InlineData("WinTAK5.6", "5.6.")]
        [InlineData("WinTAK5.7", "5.7.")]
        public void SdkVersion_IsTheSameEverywhereItIsDeclared(string folder, string line)
        {
            // WinTAK refuses a plugin whose major.minor differs from its own.
            string dir = RepoLocator.Path0(folder);
            string manifest = XDocument.Load(Path.Combine(dir, "MANIFEST.xml"))
                .Descendants("sdkVersion").Single().Value.Trim();
            string assembly = Regex.Match(File.ReadAllText(Path.Combine(dir, "Properties", "AssemblyInfo.cs")),
                @"TakSdkVersion\(""([^""]+)""\)").Groups[1].Value;
            string project = Project(dir).Descendants().Single(e => e.Name.LocalName == "TakSdkVersion").Value;

            Assert.StartsWith(line, manifest, StringComparison.Ordinal);
            Assert.Equal(manifest, assembly);
            Assert.Equal(manifest, project);
        }
    }
}
