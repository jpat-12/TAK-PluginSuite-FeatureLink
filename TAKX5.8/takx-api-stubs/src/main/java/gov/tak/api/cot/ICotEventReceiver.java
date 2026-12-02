/*
 * COMPILE-ONLY STUB. Signatures copied from the TAKX 5.8.0 Plugin API javadoc
 * (deployment-5.8.0-javadoc.jar in the TAKX 5.8.0 Offline SDK). Only the members FeatureLink
 * uses are declared. Never packaged or deployed: a real build compiles against the
 * platform-5.8.0.jar from a TAKX installation instead (see ../../README.md).
 */
package gov.tak.api.cot;

import gov.tak.api.cot.event.CotEvent;
import gov.tak.api.cot.importer.ImportResult;

import java.util.concurrent.CompletableFuture;

public interface ICotEventReceiver {
    CompletableFuture<ImportResult> cotEventReceived(CotEvent event);
}
