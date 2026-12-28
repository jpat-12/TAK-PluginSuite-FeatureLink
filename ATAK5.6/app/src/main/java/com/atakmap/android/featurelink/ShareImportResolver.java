package com.atakmap.android.featurelink;

import com.atakmap.android.importfiles.sort.ImportInPlaceResolver;
import com.atakmap.android.importfiles.sort.ImportResolver;

/**
 * Hands an accepted .featurelinkshare file to FeatureLink from where it already is. This is the
 * one class that differs between the ATAK 5.6 and 5.7 plugins; the rest is in ATAK-shared.
 */
final class ShareImportResolver {

    private ShareImportResolver() {
    }

    static ImportResolver create() {
        return ImportInPlaceResolver.fromMarshal(FeatureLinkMarshal.INSTANCE);
    }
}
