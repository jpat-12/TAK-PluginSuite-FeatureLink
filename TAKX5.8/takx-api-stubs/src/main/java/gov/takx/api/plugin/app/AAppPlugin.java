/*
 * COMPILE-ONLY STUB. Signatures copied from the TAKX 5.8.0 Plugin API javadoc
 * (deployment-5.8.0-javadoc.jar in the TAKX 5.8.0 Offline SDK). Only the members FeatureLink
 * uses are declared. Never packaged or deployed: a real build compiles against the
 * platform-5.8.0.jar from a TAKX installation instead (see ../../README.md).
 */
package gov.takx.api.plugin.app;

public abstract class AAppPlugin {
    protected IAppPluginDelegate delegate;

    protected AAppPlugin() { }

    public void setAppDelegate(IAppPluginDelegate delegate) { this.delegate = delegate; }

    public abstract void start() throws Exception;

    public abstract void stop() throws Exception;

    public abstract void shutdown() throws Exception;

    public String store() { return null; }

    public void restore(String s) { }
}
