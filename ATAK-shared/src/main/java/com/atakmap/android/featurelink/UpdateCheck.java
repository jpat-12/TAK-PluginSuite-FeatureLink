package com.atakmap.android.featurelink;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Looks for a newer release of this app on GitHub (VERSIONING.md section 4). Each app has its own
 * release tags, {@code <app>-v<version>}. The request holds nothing about the user.
 */
public final class UpdateCheck {

    private static final String REPO = "jpat-12/TAK-PluginSuite-FeatureLink";
    private static final int MAX_BYTES = 1024 * 1024;

    private UpdateCheck() {}

    /** The newest released version if it is newer than {@code installed}, else null. Blocks. */
    public static String findNewer(String app, String installed) throws java.io.IOException {
        HttpURLConnection conn = (HttpURLConnection) new URL("https://api.github.com/repos/" + REPO
                + "/git/matching-refs/tags/" + app + "-v").openConnection();
        try {
            conn.setConnectTimeout(10_000);
            conn.setReadTimeout(10_000);
            conn.setRequestProperty("User-Agent", "FeatureLink");
            if (conn.getResponseCode() != 200) return null;
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (InputStream in = conn.getInputStream()) {
                byte[] buf = new byte[8192];
                for (int n; (n = in.read(buf)) > 0 && out.size() < MAX_BYTES; ) out.write(buf, 0, n);
            }
            return newest(new String(out.toByteArray(), StandardCharsets.UTF_8), app, installed);
        } finally {
            conn.disconnect();
        }
    }

    /** The highest version among the tags in GitHub's answer, or null if none beats {@code installed}. */
    static String newest(String tags, String app, String installed) {
        Matcher m = Pattern.compile("\"refs/tags/" + Pattern.quote(app)
                + "-v(\\d{1,6}\\.\\d{1,6}\\.\\d{1,6})\"").matcher(tags);
        String best = installed;
        while (m.find()) if (compare(m.group(1), best) > 0) best = m.group(1);
        return best.equals(installed) ? null : best;
    }

    private static int compare(String a, String b) {
        String[] x = a.split("\\."), y = b.split("\\.");
        for (int i = 0; i < 3; i++) {
            int c = Integer.compare(Integer.parseInt(x[i]), Integer.parseInt(y[i]));
            if (c != 0) return c;
        }
        return 0;
    }

    public static String releaseUrl(String app, String version) {
        return "https://github.com/" + REPO + "/releases/tag/" + app + "-v" + version;
    }
}
