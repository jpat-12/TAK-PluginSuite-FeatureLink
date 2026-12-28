package com.featurelink.takx.ui;

import com.featurelink.takx.FeatureLinkController;
import com.featurelink.takx.arcgis.ArcGISAuthManager;
import com.featurelink.takx.arcgis.ArcGISLayer;
import com.featurelink.takx.arcgis.ArcGISRestClient;
import com.featurelink.takx.config.SettingsStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import javax.swing.AbstractButton;
import javax.swing.JComponent;
import javax.swing.SwingUtilities;
import javax.swing.UIManager;
import java.awt.Component;
import java.awt.Container;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class FeatureLinkPanelTest {

    private static final String HTML = "<html><img src='https://example.org/x.png'>Name";

    @TempDir Path dir;
    private SettingsStore store;
    private FeatureLinkPanel panel;

    @BeforeEach
    void setUp() throws Exception {
        store = new SettingsStore(dir);
        store.layers().add(layer(HTML, true));
        store.layers().add(layer("Second", false));
        // Never started, so nothing runs in the background.
        FeatureLinkController controller = new FeatureLinkController(store, new ArcGISAuthManager(store),
                new ArcGISRestClient(), null);
        SwingUtilities.invokeAndWait(() -> panel = new FeatureLinkPanel(controller));
    }

    private static ArcGISLayer layer(String name, boolean onDevice) {
        ArcGISLayer l = new ArcGISLayer(name, "https://example.org/" + name.hashCode() + "/FeatureServer/0", "public");
        l.downloadEnabled = onDevice;
        return l;
    }

    private static <T> List<T> all(Container in, Class<T> type) {
        List<T> out = new ArrayList<>();
        for (Component c : in.getComponents()) {
            if (type.isInstance(c)) out.add(type.cast(c));
            if (c instanceof Container) out.addAll(all((Container) c, type));
        }
        return out;
    }

    private static void layOut(Container c) {
        c.doLayout();
        for (Component child : c.getComponents()) if (child instanceof Container) layOut((Container) child);
    }

    private void changed() throws Exception {
        panel.onStateChanged();
        SwingUtilities.invokeAndWait(() -> { });
    }

    @Test
    void layerNamesAreNeverHtml() throws Exception {
        ArcGISLayer layer = store.layers().get(0);
        SwingUtilities.invokeAndWait(() -> {
            panel.open(new LayerPage(panel, layer));
            panel.open(new SharePage(panel, layer));
            panel.openLayers();
            LayerRow row = all(panel, LayerRow.class).get(0);
            assertEquals(Boolean.TRUE, row.createToolTip().getClientProperty("html.disable"));
            ActionButton named = ActionButton.of(ActionButton.Kind.RAISED, null, HTML, () -> { });
            assertNull(named.getClientProperty("html"), "Swing keeps parsed HTML here");
            assertNull(Dropdown.choice(HTML, true, () -> { }).getClientProperty("html"));
            for (JComponent c : all(panel, JComponent.class)) assertNull(c.getClientProperty("html"));
        });
    }

    @Test
    void rowsStayWhenOnlyTheirContentsChange() throws Exception {
        List<LayerRow> before = all(panel, LayerRow.class);
        assertEquals(2, before.size());
        store.layers().get(0).visible = false;
        changed();
        assertEquals(before, all(panel, LayerRow.class), "a new row would lose the keyboard focus");
        store.layers().remove(1);
        changed();
        assertEquals(before.subList(0, 1), all(panel, LayerRow.class));
    }

    @Test
    void removedLayersPageCloses() throws Exception {
        SwingUtilities.invokeAndWait(() -> panel.open(new LayerPage(panel, store.layers().get(1))));
        assertEquals(1, all(panel, LayerPage.class).size());
        store.layers().remove(1);
        changed();
        assertEquals(0, all(panel, LayerPage.class).size());
        assertEquals(1, all(panel, LayersPage.class).size());
    }

    @Test
    void aProblemStaysUntilThePersonActs() throws Exception {
        panel.onProblem("It did not work");
        panel.onStatus("Something else worked");
        SwingUtilities.invokeAndWait(() -> { });
        Strip message = all(panel, Strip.class).stream().filter(Component::isVisible).findFirst().orElseThrow();
        assertTrue(message.getText().endsWith("It did not work"), message.getText());
        SwingUtilities.invokeAndWait(() -> panel.run("Trying again", c -> { }));
        assertEquals("Trying again", message.getText());
    }

    @Test
    void everyControlHasANameAndFitsFrom320To700() throws Exception {
        SwingUtilities.invokeAndWait(() -> {
            ArcGISLayer layer = store.layers().get(0);
            List<Runnable> pages = List.of(panel::openLayers, panel::openPosition, panel::openAccount,
                    panel::openAddLayer, () -> panel.open(new LayerPage(panel, layer)),
                    () -> panel.open(new SharePage(panel, layer)), () -> panel.open(new TeamPage(panel)));
            for (int width : new int[] {320, 420, 700}) {
                for (Runnable page : pages) {
                    page.run();
                    panel.setSize(width, 560);
                    for (int i = 0; i < 3; i++) layOut(panel);
                    for (AbstractButton b : all(panel, AbstractButton.class)) {
                        if (b.getClass().getPackage() != FeatureLinkPanel.class.getPackage() || !b.isVisible()
                                || !b.getParent().isVisible()) continue;
                        String name = b.getAccessibleContext().getAccessibleName();
                        assertFalse(name == null || name.isBlank(), b.getClass().getName());
                        int x = SwingUtilities.convertPoint(b, 0, 0, panel).x;
                        assertTrue(x >= 0 && x + b.getWidth() <= width, name + " at " + width);
                        assertTrue(b.getHeight() >= 44, name + " is " + b.getHeight() + " high");
                    }
                }
            }
        });
    }

    @Test
    void takxLooksTheSameAfterwards() throws Exception {
        Map<Object, Object> before = new HashMap<>(UIManager.getDefaults());
        SwingUtilities.invokeAndWait(() -> new FeatureLinkPanel(panel.controller()));
        assertEquals(before.keySet(), new HashMap<>(UIManager.getDefaults()).keySet());
        assertEquals(before.get("Button.background"), UIManager.get("Button.background"));
    }
}
