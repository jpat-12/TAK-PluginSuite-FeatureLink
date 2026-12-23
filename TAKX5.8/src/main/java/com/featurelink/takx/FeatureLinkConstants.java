package com.featurelink.takx;

/** Plugin identity shared by the annotations and the code. */
public final class FeatureLinkConstants {

    /** TAKX plugin family (the namespace all of this jar's plugins belong to). */
    public static final String FAMILY = "com.featurelink";

    /** TAKX plugin type of the app plugin. */
    public static final String TYPE = "FeatureLink App";

    /** Plugin version, MAJOR.MINOR.PATCH. Keep in step with {@code version} in build.gradle. */
    public static final String VERSION = "2.12.14";

    /** This app in release tags: {@code takx5.8-v2.12.14}. */
    public static final String APP = "takx5.8";

    private FeatureLinkConstants() {}
}
