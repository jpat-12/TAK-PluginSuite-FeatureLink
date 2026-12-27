package com.atakmap.android.featurelink;

import android.net.Uri;
import android.util.Pair;

import com.atakmap.android.importfiles.sort.ImportResolver;

import java.io.File;
import java.io.IOException;

/**
 * Hands an accepted .featurelinkshare file to FeatureLink from where it already is. This is the
 * one class that is not in ATAK-shared: ATAK 5.6 needs its own, 5.7 to 5.9 use this one.
 *
 * <p>ATAK 5.7 removed ImportInPlaceResolver, and its {@code ImportResolver.fromMarshal()} copies
 * every accepted share into the root of the atak folder and leaves it there. Returning the file
 * itself as the destination makes ATAK skip that copy.
 */
final class ShareImportResolver {

    private ShareImportResolver() {
    }

    static ImportResolver create() {
        return new ImportResolver(null, null, FeatureLinkMarshal.CONTENT_TYPE, null) {
            @Override
            public boolean match(File file) {
                try {
                    return FeatureLinkMarshal.INSTANCE.marshal(Uri.fromFile(file)) != null;
                } catch (IOException e) {
                    return false;
                }
            }

            @Override
            public File getDestinationPath(File file) {
                return file;
            }

            @Override
            public Pair<String, String> getContentMIME() {
                return new Pair<>(FeatureLinkMarshal.CONTENT_TYPE, FeatureLinkMarshal.CONTENT_TYPE);
            }
        };
    }
}
