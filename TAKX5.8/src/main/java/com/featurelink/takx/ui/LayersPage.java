package com.featurelink.takx.ui;

import com.featurelink.takx.FeatureLinkController;
import com.featurelink.takx.arcgis.ArcGISLayer;

import javax.swing.BorderFactory;
import javax.swing.JComponent;
import java.awt.BorderLayout;
import java.awt.Component;
import java.awt.Dimension;
import java.awt.KeyboardFocusManager;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** The Layers tab: how many layers are on the map, and one row for each layer. */
final class LayersPage extends Page {

    private final TextBlock count = TextBlock.line(Theme.Weight.REGULAR, 16, Theme.QUIET, "");
    private Map<ArcGISLayer, LayerRow> rows = new LinkedHashMap<>();
    private final TextBlock emptyText = TextBlock.quiet("");
    private final Column empty;
    private final ActionButton signIn;
    private final Column signInLine;

    LayersPage(FeatureLinkPanel panel) {
        super(panel, null);
        add(new Head(), BorderLayout.NORTH);
        empty = group(6, TextBlock.heading("No layers yet"), emptyText);
        signIn = ActionButton.of(ActionButton.Kind.LINK, LineIcon.ACCOUNT, "Sign in to see your ArcGIS layers",
                panel::openAccount);
        signInLine = new Column(0);
        signInLine.setBorder(BorderFactory.createEmptyBorder(8, Theme.EDGE, 12, Theme.EDGE));
        signInLine.add(signIn);
    }

    @Override
    void refresh() {
        List<ArcGISLayer> layers = LayerText.sorted(controller.layersSnapshot());
        int onMap = LayerText.onMap(layers);
        count.setText(LayerText.plural(onMap, "layer") + " on the map", onMap + " on the map", onMap + " on map");
        boolean signedIn = controller.isAuthenticated();
        emptyText.setText(signedIn
                ? "There are no hosted feature layers in your ArcGIS account. Press Add layer to use a link, a config or a file."
                : "Press Add layer to use a link, a config or a file. Or sign in to see the layers in your ArcGIS account.");
        if (body.getComponentCount() == 0 || !layers.equals(new ArrayList<>(rows.keySet()))) rebuild(layers);
        for (LayerRow row : rows.values()) row.update();
        empty.setVisible(layers.isEmpty());
        signInLine.setVisible(!signedIn);
    }

    /** Keeps the rows of layers that are still there, and the keyboard focus if it was in one. */
    private void rebuild(List<ArcGISLayer> layers) {
        Component focused = KeyboardFocusManager.getCurrentKeyboardFocusManager().getFocusOwner();
        boolean mine = focused != null && body.isAncestorOf(focused);
        Map<ArcGISLayer, LayerRow> next = new LinkedHashMap<>();
        body.removeAll();
        body.add(empty);
        for (ArcGISLayer layer : layers) {
            LayerRow row = rows.get(layer);
            if (row == null) row = new LayerRow(panel, layer);
            next.put(layer, row);
            body.add(row);
        }
        body.add(signInLine);
        rows = next;
        body.revalidate();
        body.repaint();
        if (mine && body.isAncestorOf(focused)) focused.requestFocusInWindow();
    }

    /** Stays in place above the list. */
    private final class Head extends JComponent {

        private final ActionButton update = ActionButton.icon(LineIcon.UPDATE, 22, "Update all layers",
                () -> panel.run("Updating all layers…", FeatureLinkController::updateAllLayers));
        private final ActionButton add = ActionButton.of(ActionButton.Kind.MAIN, LineIcon.PLUS, "Add layer",
                panel::openAddLayer).big();

        Head() {
            add(count);
            add(update);
            add(add);
        }

        @Override
        public Dimension getPreferredSize() {
            return new Dimension(FeatureLinkPanel.WIDTH_PX, 58);
        }

        @Override
        public void doLayout() {
            Dimension a = add.getPreferredSize();
            add.setBounds(getWidth() - 10 - a.width, 7, a.width, 44);
            update.setBounds(add.getX() - 8 - 44, 7, 44, 44);
            count.setBounds(Theme.EDGE, 19, update.getX() - Theme.EDGE - 8, 20);
        }
    }
}
