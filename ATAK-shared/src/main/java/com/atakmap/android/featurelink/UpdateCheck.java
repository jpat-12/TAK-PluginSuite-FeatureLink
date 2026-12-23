package com.atakmap.android.featurelink;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Looks for a newer version of this app in the latest FeatureLink release on GitHub (VERSIONING.md
 * section 4). The release notes list every app, so a release that did not change this app says nothing
 * here. The request holds nothing about the user.
 */
public final class UpdateCheck {

    private static final String REPO = "jpat-12/TAK-PluginSuite-FeatureLink";
    public static final String RELEASE_URL = "https://github.com/" + REPO + "/releases/latest";
    private static final int MAX_BYTES = 1024 * 1024;

    private UpdateCheck() {}

    /** The newest released version if it is newer than {@code installed}, else null. Blocks. */
    public static String findNewer(String app, String installed) throws java.io.IOException {
        HttpURLConnection conn = (HttpURLConnection) new URL("https://api.github.com/repos/" + REPO
                + "/releases/latest").openConnection();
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

    /** This app's version in GitHub's answer, or null if it does not beat {@code installed}. */
    static String newest(String release, String app, String installed) {
        Matcher m = Pattern.compile("`" + Pattern.quote(app)
                + " (\\d{1,6}\\.\\d{1,6}\\.\\d{1,6})`").matcher(release);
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
}
