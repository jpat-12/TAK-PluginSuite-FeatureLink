package com.featurelink.takx.ui;

import com.featurelink.takx.arcgis.ArcGISLayer;

import javax.swing.BorderFactory;

/** Everything one layer can do. */
final class LayerPage extends Page {

    private static final int[] USUAL = {0, 30, 60, 180, 300, 600, 900, 1800, 3600};
    private static final int LONGEST = 86_400;

    private final ArcGISLayer layer;
    private final Switch shown;
    private final Dropdown every;
    private final TextBlock detail = TextBlock.quiet("");
    private Boolean onDevice;

    LayerPage(FeatureLinkPanel panel, ArcGISLayer layer) {
        super(panel, layer.name);
        this.layer = layer;
        shown = new Switch("Show on map", on -> panel.run(c -> c.setLayerVisible(layer, on)));
        every = Intervals.dropdown(panel, "Refresh every", USUAL, 0, LONGEST, this::seconds,
                s -> panel.run(c -> c.setRecurrenceSeconds(layer, s)));
        refresh();
    }

    private int seconds() {
        return (int) Math.min(LONGEST, layer.recurrenceMillis() / 1000);
    }

    @Override
    void refresh() {
        if (!controller.layersSnapshot().contains(layer)) {
            panel.closed(this);
            return;
        }
        bar().setTitle(layer.name);
        bar().symbols().setSymbols(controller.layerSymbols(layer));
        if (onDevice == null || onDevice != layer.downloadEnabled) {
            onDevice = layer.downloadEnabled;
            build();
        }
        shown.setSelected(layer.visible);
        every.setValue(LayerText.interval(seconds()));
        detail.setText(LayerText.detail(layer, System.currentTimeMillis())[0]);
        body.revalidate();
    }

    private void build() {
        body.removeAll();
        ActionButton share = ActionButton.of(ActionButton.Kind.RAISED, LineIcon.SHARE, "Share",
                () -> panel.open(new SharePage(panel, layer)));
        ActionButton remove = ActionButton.of(ActionButton.Kind.DANGER, LineIcon.TRASH, "Remove",
                () -> Ask.remove(panel, layer, () -> panel.run(c -> c.removeLayer(layer))));
        if (onDevice) {
            body.add(new SettingRow(TextBlock.wrapping(Theme.Weight.SEMIBOLD, 17, Theme.TEXT, "Show on map"),
                    null, shown, false));
        } else {
            body.add(group(0, new ButtonRow(52, ActionButton.of(ActionButton.Kind.MAIN, LineIcon.DOWNLOAD,
                    "Get this layer", () -> panel.download(layer)).big())));
        }
        body.add(new SettingRow("Refresh every", null, every));
        if (onDevice) {
            body.add(new SettingRow("Keep it in the list only", null, ActionButton.of(ActionButton.Kind.RAISED, null,
                    "Take off map", () -> panel.run(c -> c.clearLayerFromMap(layer)))));
        }
        ButtonRow actions = onDevice
                ? new ButtonRow(48, ActionButton.of(ActionButton.Kind.RAISED, LineIcon.UPDATE, "Update",
                        () -> panel.download(layer)), share, remove)
                : new ButtonRow(48, share, remove);
        body.add(group(12, actions, detail));
        if (layer.displayConfigJson != null) {
            body.add(note("Symbols and labels come from a FeatureLink config."));
        }
        body.add(note(layer.url));
        body.repaint();
    }

    private static Column note(String text) {
        Column c = group(0, TextBlock.wrapping(Theme.Weight.REGULAR, 15, Theme.QUIET, text));
        c.setBorder(BorderFactory.createEmptyBorder(0, Theme.EDGE, 12, Theme.EDGE));
        return c;
    }
}
