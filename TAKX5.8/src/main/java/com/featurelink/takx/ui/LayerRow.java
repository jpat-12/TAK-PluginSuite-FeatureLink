package com.featurelink.takx.ui;

import com.featurelink.takx.arcgis.ArcGISLayer;

import javax.swing.JComponent;
import javax.swing.JToolTip;
import java.awt.Cursor;
import java.awt.Dimension;
import java.awt.Graphics;
import java.awt.event.MouseAdapter;
import java.awt.event.MouseEvent;

/** One layer in the list. A click anywhere but on the switch or download button opens its page. */
final class LayerRow extends JComponent {

    private static final int HEIGHT_PX = 66;
    /** Under this width a row shows one symbol, so that more of the name fits. */
    private static final int NARROW = 380;

    private final FeatureLinkPanel panel;
    private final ArcGISLayer layer;
    private final Switch shown;
    private final ActionButton download;
    private final TextBlock name = TextBlock.line(Theme.Weight.SEMIBOLD, 17, Theme.TEXT, "");
    private final TextBlock detail = TextBlock.line(Theme.Weight.REGULAR, 15, Theme.QUIET, "");
    private final SymbolStrip symbols = new SymbolStrip();
    private final ActionButton open;
    private boolean hover;

    LayerRow(FeatureLinkPanel panel, ArcGISLayer layer) {
        this.panel = panel;
        this.layer = layer;
        shown = new Switch("Show " + layer.name, on -> panel.run(c -> c.setLayerVisible(layer, on)));
        download = ActionButton.of(ActionButton.Kind.RAISED, LineIcon.DOWNLOAD, "", () -> panel.download(layer))
                .big().sized(Switch.WIDTH_PX, 44);
        Runnable openPage = () -> panel.open(new LayerPage(panel, layer));
        open = ActionButton.icon(LineIcon.FORWARD, 22, "Open " + layer.name, openPage);
        add(shown);
        add(download);
        add(name);
        add(detail);
        add(symbols);
        add(open);
        setCursor(Cursor.getPredefinedCursor(Cursor.HAND_CURSOR));
        addMouseListener(new MouseAdapter() {
            @Override
            public void mouseClicked(MouseEvent e) {
                if (e.getButton() == MouseEvent.BUTTON1) openPage.run();
            }

            @Override
            public void mouseEntered(MouseEvent e) {
                hover = true;
                repaint();
            }

            @Override
            public void mouseExited(MouseEvent e) {
                hover = false;
                repaint();
            }
        });
        update();
    }

    void update() {
        shown.setVisible(layer.downloadEnabled);
        shown.setSelected(layer.visible);
        shown.getAccessibleContext().setAccessibleName("Show " + layer.name);
        download.setVisible(!layer.downloadEnabled);
        download.describe("Get " + layer.name);
        open.describe("Open " + layer.name);
        name.setText(layer.name);
        detail.setText(LayerText.detail(layer, System.currentTimeMillis()));
        symbols.setSymbols(panel.controller().layerSymbols(layer));
        setToolTipText(layer.name);
        revalidate();
    }

    @Override
    public JToolTip createToolTip() {
        JToolTip tip = super.createToolTip();
        Theme.plainText(tip);
        return tip;
    }

    /** The name in full, only when the row had to cut it. */
    @Override
    public String getToolTipText(MouseEvent e) {
        return name.isCut(name.getWidth()) ? layer.name : null;
    }

    @Override
    public Dimension getPreferredSize() {
        return new Dimension(FeatureLinkPanel.WIDTH_PX, HEIGHT_PX);
    }

    @Override
    public void doLayout() {
        int w = getWidth();
        shown.setBounds(Theme.EDGE, 11, Switch.WIDTH_PX, 44);
        download.setBounds(Theme.EDGE, 11, Switch.WIDTH_PX, 44);
        open.setBounds(w - 6 - 36, 11, 36, 44);
        symbols.setMost(w < NARROW ? 1 : 3);
        Dimension s = symbols.getPreferredSize();
        int right = open.getX() - (s.width == 0 ? 4 : 12);
        symbols.setBounds(right - s.width, (HEIGHT_PX - s.height) / 2, s.width, s.height);
        int x = Theme.EDGE + Switch.WIDTH_PX + 12;
        int textWidth = symbols.getX() - x - (s.width == 0 ? 0 : 10);
        name.setBounds(x, 11, textWidth, 22);
        detail.setBounds(x, 34, textWidth, 20);
    }

    @Override
    protected void paintComponent(Graphics g) {
        if (hover) {
            g.setColor(Theme.HOVER);
            g.fillRect(0, 0, getWidth(), getHeight());
        }
        g.setColor(Theme.LINE);
        g.fillRect(0, 0, getWidth(), 1);
    }
}
