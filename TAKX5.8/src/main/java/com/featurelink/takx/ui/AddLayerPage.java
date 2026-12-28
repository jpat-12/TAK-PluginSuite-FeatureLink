package com.featurelink.takx.ui;

import com.featurelink.takx.FeatureLinkController;

import javax.swing.JFileChooser;
import javax.swing.filechooser.FileNameExtensionFilter;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/** Adds a layer from a link, a config or a file. */
final class AddLayerPage extends Page {

    private static final long LARGEST_FILE = 5_000_000;

    private final Field text = Field.area("Link or config", 130);

    /** @param again what the person pasted last time, when that did not work; otherwise empty */
    AddLayerPage(FeatureLinkPanel panel, String again) {
        super(panel, "Add layer");
        text.input.setText(again);
        body.add(group(14,
                TextBlock.quiet("Paste the layer's ArcGIS link, a TAK Portal link, or the text of a FeatureLink code or config."),
                text,
                new ButtonRow(52, ActionButton.of(ActionButton.Kind.MAIN, LineIcon.PLUS, "Add layer", this::add).big())));
        body.add(new SettingRow("Have a file?", ".featurelinkshare or .json",
                ActionButton.of(ActionButton.Kind.RAISED, LineIcon.OPEN, "Open file", this::openFile)));
    }

    private void add() {
        String typed = text.text();
        if (typed.isEmpty()) {
            panel.onProblem("Paste a link or config first");
            text.input.requestFocusInWindow();
            return;
        }
        panel.openLayers();
        panel.adding(typed);
        if (FeatureLinkController.looksLikeServiceUrl(typed)) panel.run(c -> c.addLayerByUrl(typed));
        else panel.run(c -> c.importConfig(typed, panel::chooseLayer));
    }

    private void openFile() {
        JFileChooser chooser = new JFileChooser();
        chooser.setFileFilter(new FileNameExtensionFilter("FeatureLink config (*.featurelinkshare, *.json)",
                "featurelinkshare", "json"));
        if (chooser.showOpenDialog(panel) != JFileChooser.APPROVE_OPTION) return;
        try {
            File f = chooser.getSelectedFile();
            if (f.length() > LARGEST_FILE) {
                panel.onProblem("That file is too large to be a FeatureLink config");
                return;
            }
            String config = Files.readString(f.toPath(), StandardCharsets.UTF_8);
            panel.openLayers();
            panel.run(c -> c.importConfig(config, panel::chooseLayer));
        } catch (Exception ex) {
            panel.onProblem("Could not read that file: " + ex.getMessage());
        }
    }
}
