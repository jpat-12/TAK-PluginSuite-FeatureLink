/*
 * COMPILE-ONLY STUB. Signatures copied from the TAKX 5.8.0 Plugin API javadoc
 * (deployment-5.8.0-javadoc.jar in the TAKX 5.8.0 Offline SDK). Only the members FeatureLink
 * uses are declared. Never packaged or deployed: a real build compiles against the
 * platform-5.8.0.jar from a TAKX installation instead (see ../../README.md).
 */
package gov.takx.api.mapobject;

import gov.tak.api.maps.coords.GeoPoint;

public abstract class MapObjectSpec {
    public String getKey() { throw new UnsupportedOperationException("stub"); }

    public static MapObjectSpec.Builder builder(String family, String type, String unitId) {
        throw new UnsupportedOperationException("stub");
    }

    public abstract static class Builder {
        public abstract Builder name(String name);

        public abstract Builder description(String description);

        public abstract Builder geoPoint(GeoPoint geoPoint);

        public abstract Builder uid(String uid);

        public abstract Builder cotType(String cotType);

        public MapObjectSpec build() { throw new UnsupportedOperationException("stub"); }
    }
}
