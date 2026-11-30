/*
 * COMPILE-ONLY STUB. Signatures copied from the TAKX 5.8.0 Plugin API javadoc
 * (deployment-5.8.0-javadoc.jar in the TAKX 5.8.0 Offline SDK). Only the members FeatureLink
 * uses are declared. Never packaged or deployed: a real build compiles against the
 * platform-5.8.0.jar from a TAKX installation instead (see ../../README.md).
 */
package gov.takx.api.mapobject;

import gov.tak.api.maps.MapItem;
import gov.tak.api.maps.coords.GeoPoint;
import gov.takx.api.coordinatesystem.ILocation;

import java.awt.image.BufferedImage;

public interface IMapObject extends MapItem {
    void setVisible(boolean visible);

    boolean isVisible();

    default boolean setLocation(ILocation location, boolean manualLocation) { return false; }

    GeoPoint getLocation();

    default boolean hasLocation() { return true; }

    void setDescription(String description);

    void setName(String name);

    String getName();

    String getKey();

    void setExternalIconImage(BufferedImage image);

    default void resetIconImage() { }
}
