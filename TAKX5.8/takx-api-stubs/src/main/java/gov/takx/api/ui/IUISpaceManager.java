/*
 * COMPILE-ONLY STUB. Signatures copied from the TAKX 5.8.0 Plugin API javadoc
 * (deployment-5.8.0-javadoc.jar in the TAKX 5.8.0 Offline SDK). Only the members FeatureLink
 * uses are declared. Never packaged or deployed: a real build compiles against the
 * platform-5.8.0.jar from a TAKX installation instead (see ../../README.md).
 */
package gov.takx.api.ui;

import gov.takx.api.toolbar.IToolbarButton;
import gov.takx.platform.ui.ComponentDescriptor;

import java.awt.Component;

public interface IUISpaceManager {
    // The return type is part of the JVM method descriptor: it must be IToolbarButton exactly,
    // or TAKX throws NoSuchMethodError when the app starts.
    IToolbarButton addComponent(ComponentDescriptor componentDescriptor, Component component);

    void removeComponent(Component component);

    void showComponent(Component component);
}
