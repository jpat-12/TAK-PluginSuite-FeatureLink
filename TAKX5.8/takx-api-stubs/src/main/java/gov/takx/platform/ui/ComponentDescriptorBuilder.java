/*
 * COMPILE-ONLY STUB. Signatures copied from the TAKX 5.8.0 Plugin API javadoc
 * (deployment-5.8.0-javadoc.jar in the TAKX 5.8.0 Offline SDK). Only the members FeatureLink
 * uses are declared. Never packaged or deployed: a real build compiles against the
 * platform-5.8.0.jar from a TAKX installation instead (see ../../README.md).
 */
package gov.takx.platform.ui;

import gov.takx.api.ui.ComponentPosition;

import java.awt.Component;
import java.net.URL;

public class ComponentDescriptorBuilder {
    public ComponentDescriptorBuilder(Component component, String name) { }

    public ComponentDescriptorBuilder setIcon(URL url) { return this; }

    public ComponentDescriptorBuilder setTooltipText(String tooltipText) { return this; }

    public ComponentDescriptorBuilder setComponentPosition(ComponentPosition componentPosition) { return this; }

    public ComponentDescriptor build() { return new ComponentDescriptor(); }
}
