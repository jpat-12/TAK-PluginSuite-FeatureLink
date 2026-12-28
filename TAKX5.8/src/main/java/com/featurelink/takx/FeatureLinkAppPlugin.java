package com.featurelink.takx;

import com.featurelink.takx.arcgis.ArcGISAuthManager;
import com.featurelink.takx.arcgis.ArcGISRestClient;
import com.featurelink.takx.config.SettingsStore;
import com.featurelink.takx.map.TakxMapBridge;
import com.featurelink.takx.ui.FeatureLinkPanel;

import gov.takx.api.annotation.InvokeOnEDT;
import gov.takx.api.mapobject.IMapObjectManager;
import gov.tak.api.cot.ICotEventReceiver;
import gov.takx.api.plugin.annotations.AppPlugin;
import gov.takx.api.plugin.annotations.PluginDescriptor;
import gov.takx.api.plugin.annotations.PluginSpecification;
import gov.takx.api.plugin.app.AAppPlugin;
import gov.takx.api.plugin.support.SupportedPlatformVersion;
import gov.takx.api.ui.ComponentPosition;
import gov.takx.api.ui.IUISpaceManager;
import gov.takx.platform.ui.ComponentDescriptor;
import gov.takx.platform.ui.ComponentDescriptorBuilder;
import jakarta.inject.Inject;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * FeatureLink for TAKX: bridges TAKX and Esri ArcGIS Feature Services. Signs in to ArcGIS
 * Online/Enterprise, puts hosted feature layers on the globe as CoT markers (styled by
 * FeatureLink display configs), keeps them refreshed, streams this station's PLI to a hosted
 * layer, and imports/exports the same QR/config/{@code .featurelinkshare} payloads as the
 * ATAK, WinTAK, CloudTAK and TAK Portal parts of the suite.
 *
 * <p>Structure follows the TAKX 5.8 curriculum's Raven app plugin: an {@link AAppPlugin}
 * whose {@code start()} docks a Swing panel through {@link IUISpaceManager}.
 */
@AppPlugin(
        spec = @PluginSpecification(
                family = FeatureLinkConstants.FAMILY,
                type = FeatureLinkConstants.TYPE,
                version = FeatureLinkConstants.VERSION,
                iconPath = "featurelink.png",
                minimumSupportedVersion = SupportedPlatformVersion.V5_8
        ),
        descriptor = @PluginDescriptor(
                name = "FeatureLink",
                description = "Bridge TAKX and Esri ArcGIS Feature Services",
                longDescription = "Sign in to ArcGIS, show hosted feature layers on the globe with FeatureLink "
                        + "display configs, auto-refresh them, send this station's PLI to a feature layer, "
                        + "and share layer configs with ATAK, WinTAK, CloudTAK and TAK Portal users.",
                vendor = "TAK-PluginSuite-FeatureLink"
        )
)
@SuppressWarnings("UnusedDeclaration")
public class FeatureLinkAppPlugin extends AAppPlugin {

    private static final Logger logger = LoggerFactory.getLogger(FeatureLinkAppPlugin.class);

    @Inject
    private IMapObjectManager mapObjectManager;

    /** TAKX's CoT intake; feature markers are imported through it like network CoT. */
    @Inject
    private ICotEventReceiver cotEventReceiver;

    private FeatureLinkController controller;
    private TakxMapBridge mapBridge;
    private FeatureLinkPanel panel;

    @Override
    public void start() {
        SettingsStore store = new SettingsStore(SettingsStore.defaultDirectory());
        mapBridge = new TakxMapBridge(delegate, mapObjectManager, cotEventReceiver);
        controller = new FeatureLinkController(store, new ArcGISAuthManager(store), new ArcGISRestClient(), mapBridge);
        setupUI();
        controller.start();
        panel.checkForUpdate();
        logger.info("FeatureLink started; settings in {}", store.getDirectory());
    }

    @InvokeOnEDT
    private void setupUI() {
        panel = new FeatureLinkPanel(controller);
        controller.addListener(panel);

        ComponentDescriptor descriptor = new ComponentDescriptorBuilder(panel, "FeatureLink")
                .setIcon(getClass().getClassLoader().getResource("featurelink.png"))
                .setTooltipText("FeatureLink: ArcGIS feature layers")
                .setComponentPosition(ComponentPosition.RIGHT)
                .build();
        IUISpaceManager ui = delegate.getUISpaceManager();
        ui.addComponent(descriptor, panel);
        ui.showComponent(panel);
    }

    @Override
    public void stop() {
        if (controller != null) {
            controller.stop();
            if (panel != null) controller.removeListener(panel);
        }
        // Same as ATAK's disposeImpl(): feature markers don't outlive the plugin. They come
        // back on the next start, because layers that were on the map are re-downloaded.
        if (mapBridge != null) mapBridge.removeAll();
        teardownUI();
    }

    @InvokeOnEDT
    private void teardownUI() {
        if (panel != null) delegate.getUISpaceManager().removeComponent(panel);
    }

    @Override
    public void shutdown() {
        panel = null;
        controller = null;
        mapBridge = null;
    }
}
