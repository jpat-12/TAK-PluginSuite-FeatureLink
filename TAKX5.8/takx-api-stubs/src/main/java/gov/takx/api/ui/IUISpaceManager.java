/*
 * COMPILE-ONLY STUB. Signatures copied from the TAKX 5.8.0 Plugin API javadoc
 * (deployment-5.8.0-javadoc.jar in the TAKX 5.8.0 Offline SDK). Only the members FeatureLink
 * uses are declared. Never packaged or deployed: a real build compiles against the
 * platform-5.8.0.jar from a TAKX installation instead (see ../../README.md).
 */
package gov.takx.api.ui;

import gov.takx.platform.ui.ComponentDescriptor;

import java.awt.Component;

public interface IUISpaceManager {
    /** Real return type is IToolbarButton; FeatureLink ignores it. */
    Object addComponent(ComponentDescriptor componentDescriptor, Component component);

    void removeComponent(Component component);

    void showComponent(Component component);
}
