package com.featurelink.takx.ui;

import com.featurelink.takx.arcgis.ArcGISLayer;

import javax.swing.JFileChooser;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/** The ways to give a layer to someone else. */
final class SharePage extends Page {

    private final ArcGISLayer layer;

    SharePage(FeatureLinkPanel panel, ArcGISLayer layer) {
        super(panel, "Share " + layer.name);
        this.layer = layer;
        body.add(group(12, TextBlock.quiet("A file has the layer with its symbols and labels. Send it to someone "
                        + "with ATAK or WinTAK as a data package, or open it in another TAKX."),
                new ButtonRow(52, ActionButton.of(ActionButton.Kind.MAIN, LineIcon.SAVE, "Save a file",
                        this::saveFile).big())));
        body.add(new SettingRow("Code to scan", "Has the layer's link and name.",
                ActionButton.of(ActionButton.Kind.RAISED, LineIcon.QR, "Show code", this::showCode)));
        body.add(new SettingRow("Config as text", "The same as the file.",
                ActionButton.of(ActionButton.Kind.RAISED, LineIcon.COPY, "Copy config",
                        () -> panel.copy(controller.buildShareJson(layer), "Config copied"))));
        body.add(new SettingRow("ArcGIS link", "The layer's address only.",
                ActionButton.of(ActionButton.Kind.RAISED, LineIcon.LINK, "Copy link",
                        () -> panel.copy(layer.url, "Link copied"))));
    }

    private void showCode() {
        try {
            panel.open(new CodePage(panel, layer.name, controller.buildLayerQrPayload(layer),
                    "In ATAK, open FeatureLink and scan this code to add the layer."));
        } catch (Exception ex) {
            panel.onProblem("Could not make a code: " + ex.getMessage());
        }
    }

    private void saveFile() {
        String json = controller.buildShareJson(layer);
        if (json == null) {
            panel.onProblem("Could not make the file");
            return;
        }
        JFileChooser chooser = new JFileChooser();
        chooser.setSelectedFile(new File(layer.name.replaceAll("[^a-zA-Z0-9 _-]", "_") + ".featurelinkshare"));
        if (chooser.showSaveDialog(panel) != JFileChooser.APPROVE_OPTION) return;
        try {
            Files.writeString(chooser.getSelectedFile().toPath(), json, StandardCharsets.UTF_8);
            panel.onStatus("Saved " + chooser.getSelectedFile().getName());
        } catch (Exception ex) {
            panel.onProblem("Could not save the file. Try another folder. (" + ex.getMessage() + ")");
        }
    }
}
