/*
 * COMPILE-ONLY STUB. Signatures copied from the TAKX 5.8.0 Plugin API javadoc
 * (deployment-5.8.0-javadoc.jar in the TAKX 5.8.0 Offline SDK). Only the members FeatureLink
 * uses are declared. Never packaged or deployed: a real build compiles against the
 * platform-5.8.0.jar from a TAKX installation instead (see ../../README.md).
 */
package gov.takx.api.plugin.app;

import gov.takx.api.globe.IGlobeManager;
import gov.takx.api.mapobject.CreationFailedException;
import gov.takx.api.mapobject.IMapObject;
import gov.takx.api.mapobject.MapObjectSpec;
import gov.takx.api.ui.IUISpaceManager;

public interface IAppPluginDelegate {
    IMapObject getOrCreateMapObject(MapObjectSpec mapObjectSpec) throws CreationFailedException;

    IGlobeManager getGlobeManager();

    IUISpaceManager getUISpaceManager();
}
